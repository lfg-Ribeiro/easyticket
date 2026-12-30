import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendMetaPurchase } from "../_shared/metaCapi.ts";
import { EMAIL_FOOTER_HTML, SUPPORT_EMAIL } from "../_shared/emailFooter.ts";
import { renderAccountAccessBlock } from "../_shared/firstAccess.ts";
import { generateOrderTicketsPdf, type OrderPdfResult } from "../_shared/ticketPdf.ts";
import { sendTicketPdfWhatsapp } from "../_shared/whatsapp.ts";
import { escapeHtml, isPaidAsaasStatus, paymentBelongsToOrder, randomHex, timingSafeEqual } from "../_shared/security.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    console.log("🚀 [WEBHOOK] Asaas webhook invoked");

    // Token obrigatório (Asaas → Integrações → Webhooks → "Token de autenticação", o mesmo valor do
    // secret ASAAS_WEBHOOK_SECRET). Sem o secret configurado, nada é aceito: antes, a ausência do
    // secret fazia o webhook confiar em qualquer chamada. 401 faz o Asaas tentar de novo depois.
    const expectedSecret = Deno.env.get("ASAAS_WEBHOOK_SECRET") ?? "";
    const receivedToken = req.headers.get("asaas-access-token") ?? "";
    if (!expectedSecret || !timingSafeEqual(receivedToken, expectedSecret)) {
      console.error(`❌ [WEBHOOK] Rejected: ${expectedSecret ? "invalid token" : "ASAAS_WEBHOOK_SECRET not configured"}`);
      return new Response(JSON.stringify({ received: false, error: "unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const event = body.event;
    console.log(`📩 [WEBHOOK] Event: ${event}`);

    // Only process payment confirmations
    if (event !== "PAYMENT_RECEIVED" && event !== "PAYMENT_CONFIRMED") {
      console.log(`⏭️ [WEBHOOK] Ignoring event: ${event}`);
      return new Response(JSON.stringify({ received: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const paymentId = body.payment?.id;
    const externalReference = body.payment?.externalReference;
    if (!paymentId) {
      console.error("❌ [WEBHOOK] No payment.id in payload");
      return new Response(JSON.stringify({ received: true, error: "no payment id" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(`💳 [WEBHOOK] Processing payment: ${paymentId} | externalReference: ${externalReference || "none"}`);

    // Segunda trava: confere a cobrança direto na API do Asaas (status pago + pedido certo) em vez de
    // confiar no corpo da chamada. Sem ASAAS_API_KEY (modo de teste), segue só com o token.
    const asaasApiKey = Deno.env.get("ASAAS_API_KEY");
    let verifiedPayment: { status?: string; externalReference?: string | null } | null = null;
    if (asaasApiKey) {
      const asaasBase = Deno.env.get("ASAAS_PRODUCTION") === "true" ? "https://api.asaas.com/v3" : "https://sandbox.asaas.com/api/v3";
      const verifyRes = await fetch(`${asaasBase}/payments/${encodeURIComponent(paymentId)}`, {
        headers: { access_token: asaasApiKey },
      });
      if (!verifyRes.ok) {
        console.error(`❌ [WEBHOOK] Could not verify payment ${paymentId} with Asaas [${verifyRes.status}]`);
        // 503: o Asaas reenvia o evento mais tarde
        return new Response(JSON.stringify({ received: false, error: "verification unavailable" }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      verifiedPayment = await verifyRes.json();
      if (!isPaidAsaasStatus(verifiedPayment?.status)) {
        console.warn(`⏭️ [WEBHOOK] Payment ${paymentId} is not paid on Asaas (${verifiedPayment?.status}); ignoring`);
        return new Response(JSON.stringify({ received: true, ignored: "not paid" }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    } else {
      console.warn("⚠️ [WEBHOOK] ASAAS_API_KEY not configured: payment not verified with Asaas");
    }
    // Referência do pedido: a do Asaas (confiável) quando verificada; senão a do corpo (token já conferido)
    const trustedReference = verifiedPayment ? (verifiedPayment.externalReference ?? null) : externalReference;

    // CRITICAL: Use SERVICE_ROLE_KEY to bypass RLS for UPDATE
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Try to find order by transaction_id (Asaas payment id)
    let { data: order, error: findError } = await supabaseAdmin
      .from("orders")
      .select("id, payment_status, quantity, buyer_name, buyer_email, event_id")
      .eq("transaction_id", paymentId)
      .maybeSingle();

    // Fallback: find by externalReference (order id) if transaction_id wasn't linked yet
    if ((!order || findError) && trustedReference) {
      console.log(`🔍 [WEBHOOK] Fallback lookup by externalReference: ${trustedReference}`);
      const fallback = await supabaseAdmin
        .from("orders")
        .select("id, payment_status, quantity, buyer_name, buyer_email, event_id")
        .eq("id", trustedReference)
        .maybeSingle();
      order = fallback.data;
      findError = fallback.error;

      // Backfill transaction_id so future events match directly
      if (order) {
        await supabaseAdmin
          .from("orders")
          .update({ transaction_id: paymentId })
          .eq("id", order.id);
        console.log(`🔗 [WEBHOOK] Backfilled transaction_id for order ${order.id}`);
      }
    }

    if (!order) {
      console.error("❌ [WEBHOOK] Order not found for payment:", paymentId, findError);
      return new Response(JSON.stringify({ received: true, error: "order not found" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // A cobrança verificada no Asaas precisa ser deste pedido
    if (verifiedPayment && !paymentBelongsToOrder(verifiedPayment, order.id)) {
      console.error(`❌ [WEBHOOK] Payment ${paymentId} belongs to another order; ignoring`);
      return new Response(JSON.stringify({ received: true, ignored: "payment/order mismatch" }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Skip if already confirmed
    if (order.payment_status === "confirmed" || order.payment_status === "paid") {
      console.log(`✅ [WEBHOOK] Order ${order.id} already confirmed, skipping`);
      return new Response(JSON.stringify({ received: true, already_confirmed: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(`🔄 [WEBHOOK] Updating order ${order.id} from '${order.payment_status}' → 'confirmed'`);

    // Update order status to confirmed
    const { error: updateError } = await supabaseAdmin
      .from("orders")
      .update({ payment_status: "confirmed" })
      .eq("id", order.id);

    if (updateError) {
      console.error("❌ [WEBHOOK] Failed to update order:", updateError);
    } else {
      console.log(`✅ [WEBHOOK] Order ${order.id} updated to confirmed`);
    }

    // Recovery: a paid order may have expired (15-min cleanup deletes its tickets
    // and returns stock). Re-issue the tickets and consume the stock again.
    const { count: ticketCount } = await supabaseAdmin
      .from("tickets").select("id", { count: "exact", head: true }).eq("order_id", order.id);
    if (!ticketCount) {
      const { data: prof } = await supabaseAdmin
        .from("profiles").select("auth_id").ilike("email", order.buyer_email).maybeSingle();

      // Pedidos novos (setores/combos): re-emite item por item a partir de order_items (lote,
      // setor, combo e lote parceiro gravados na compra) e baixa de novo o estoque de cada lote,
      // combo e lote do evento parceiro, de forma atômica no banco. Combo com ingresso automático
      // gera 2 ingressos por unidade (Evento 1 + evento parceiro); combo externo, 1 com instruções.
      const { data: reissue, error: reissueErr } = await supabaseAdmin
        .rpc("reissue_order_tickets", { p_order_id: order.id, p_user_id: prof?.auth_id ?? null });

      if (reissueErr) {
        console.error("❌ [WEBHOOK] reissue_order_tickets failed:", reissueErr);
      } else if (reissue?.legacy) {
        // Pedido antigo (antes dos setores, sem order_items): caminho legado, adivinha o lote pelo preço
        const { data: full } = await supabaseAdmin
          .from("orders").select("subtotal, buyer_cpf").eq("id", order.id).single();
        const unitPrice = Number(full?.subtotal || 0) / Math.max(order.quantity, 1);
        const { data: batches } = await supabaseAdmin
          .from("ticket_batches").select("id, price, is_active").eq("event_id", order.event_id);
        const batch = (batches || []).find((b) => Number(b.price) === unitPrice && b.is_active)
          || (batches || []).find((b) => Number(b.price) === unitPrice);
        const rows = Array.from({ length: order.quantity }, (_, i) => ({
          order_id: order.id,
          event_id: order.event_id,
          batch_id: batch?.id ?? null,
          qr_code: `TICKET-${randomHex(4)}-${i + 1}-${randomHex(4)}`,
          holder_name: order.buyer_name,
          holder_email: order.buyer_email,
          holder_cpf: full?.buyer_cpf ? String(full.buyer_cpf).replace(/\D/g, "") : null,
          check_in_status: "valid",
          user_id: prof?.auth_id ?? null,
        }));
        const { error: tErr } = await supabaseAdmin.from("tickets").insert(rows);
        if (tErr) console.error("❌ [WEBHOOK] Failed to re-issue tickets:", tErr);
        else {
          console.log(`🎫 [WEBHOOK] Re-issued ${rows.length} legacy ticket(s) for expired-but-paid order ${order.id}`);
          if (batch) await supabaseAdmin.rpc("consume_batch_tickets", { p_batch_id: batch.id, p_quantity: order.quantity });
        }
      } else {
        console.log(`🎫 [WEBHOOK] Re-issued ${reissue?.issued ?? 0} ticket(s) for expired-but-paid order ${order.id}` +
          (reissue?.oversold ? ` (⚠️ ${reissue.oversold} acima do estoque)` : ""));
      }
    }

    // PDF dos ingressos (anexo do e-mail + WhatsApp); falha aqui nunca bloqueia a confirmação
    let ticketPdf: OrderPdfResult | null = null;
    try {
      ticketPdf = await generateOrderTicketsPdf(supabaseAdmin, order.id);
      console.log(`📄 [WEBHOOK] PDF generated: ${ticketPdf?.ticketCount ?? 0} page(s)`);
    } catch (pdfErr) {
      console.error("❌ [WEBHOOK] PDF generation failed:", pdfErr);
    }

    // Send confirmation email via Resend
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (resendApiKey) {
      const { data: eventData } = await supabaseAdmin
        .from("events")
        .select("title, event_date, event_time, venue")
        .eq("id", order.event_id)
        .single();

      // Resumo por setor/combo (ex.: "2x Pista · 1x Combo Esquenta + Festa"); some quando é tudo
      // do setor "Geral"
      const { data: items } = await supabaseAdmin
        .from("order_items")
        .select("item_type, sector_name, quantity, combo_title, auto_partner_ticket, partner_instructions")
        .eq("order_id", order.id);
      const sectorTotals = new Map<string, number>();
      for (const it of items || []) {
        const title = String(it.combo_title ?? "").trim();
        const key = it.item_type === "combo" ? (/^combo\b/i.test(title) ? title : `Combo ${title}`) : it.sector_name;
        sectorTotals.set(key, (sectorTotals.get(key) || 0) + it.quantity);
      }
      // Combos: avisa do ingresso do evento parceiro ou mostra as instruções de uso
      const comboNotesHtml = (items || [])
        .filter((it) => it.item_type === "combo")
        .map((it) => {
          const note = it.auto_partner_ticket
            ? "Inclui um ingresso para o evento parceiro — ele já está em Meus Ingressos."
            : it.partner_instructions || "";
          return note
            ? `<tr><td colspan="2" style="padding: 8px 12px; background: #fef3c7; border-radius: 8px; color: #92400e; font-size: 13px;"><strong>${escapeHtml(it.combo_title || "Combo")}:</strong> ${escapeHtml(note)}</td></tr>`
            : "";
        })
        .join("");
      const showSectors = sectorTotals.size > 1 || (sectorTotals.size === 1 && !sectorTotals.has("Geral"));
      const ticketsLabel = showSectors
        ? [...sectorTotals].map(([name, qty]) => `${qty}x ${escapeHtml(name)}`).join(" · ")
        : `${order.quantity}x`;

      const emailHtml = `
        <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff;">
          <div style="background: linear-gradient(135deg, #2563eb 0%, #7c3aed 100%); padding: 32px 24px; border-radius: 12px 12px 0 0; text-align: center;">
            <h1 style="color: #ffffff; margin: 0; font-size: 24px;">🎫 EasyTicket</h1>
            <p style="color: rgba(255,255,255,0.9); margin: 8px 0 0; font-size: 14px;">Pagamento confirmado!</p>
          </div>
          <div style="padding: 32px 24px;">
            <h2 style="color: #1e293b; margin: 0 0 8px; font-size: 20px;">Olá, ${escapeHtml(order.buyer_name)}! 🎉</h2>
            <p style="color: #64748b; margin: 0 0 24px; font-size: 15px;">
              Seu pagamento para <strong>${escapeHtml(eventData?.title || "o evento")}</strong> foi confirmado!
            </p>
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin-bottom: 24px;">
              <table style="width: 100%; border-collapse: collapse;">
                <tr><td style="padding: 8px 0; color: #64748b;">📅 Data</td><td style="padding: 8px 0; color: #1e293b; text-align: right; font-weight: 600;">${escapeHtml(eventData?.event_date || "")} às ${escapeHtml(eventData?.event_time || "")}</td></tr>
                <tr><td style="padding: 8px 0; color: #64748b;">📍 Local</td><td style="padding: 8px 0; color: #1e293b; text-align: right; font-weight: 600;">${escapeHtml(eventData?.venue || "")}</td></tr>
                <tr><td style="padding: 8px 0; color: #64748b;">🎫 Ingressos</td><td style="padding: 8px 0; color: #1e293b; text-align: right; font-weight: 600;">${ticketsLabel}</td></tr>
                ${comboNotesHtml}
              </table>
            </div>
            <p style="color: #64748b; font-size: 14px; text-align: center;">Acesse o app para ver seu QR Code.</p>
            ${renderAccountAccessBlock({ isNewUser: false, tempPassword: null })}
          </div>
          ${EMAIL_FOOTER_HTML}
        </div>
      `;

      try {
        const resendRes = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: "EasyTicket <contato@easyticket.dev.br>",
            reply_to: SUPPORT_EMAIL,
            to: [order.buyer_email],
            subject: `🎫 Pagamento confirmado - ${eventData?.title || "seu evento"}!`,
            html: emailHtml,
            ...(ticketPdf ? { attachments: [{ filename: ticketPdf.fileName, content: ticketPdf.pdfBase64 }] } : {}),
          }),
        });
        const resendBody = await resendRes.text();
        console.log(`📧 Resend response [${resendRes.status}]:`, resendBody);
      } catch (emailErr) {
        console.error("❌ Email error:", emailErr);
      }
    }

    if (ticketPdf) await sendTicketPdfWhatsapp(ticketPdf);

    // Meta CAPI Purchase (isolated; never blocks the 200 OK)
    await sendMetaPurchase(supabaseAdmin, order.id);

    return new Response(JSON.stringify({ received: true, order_id: order.id, status: "confirmed" }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("❌ Webhook error:", err);
    // Always return 200 to prevent Asaas retries
    return new Response(JSON.stringify({ received: true, error: "processing error" }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});