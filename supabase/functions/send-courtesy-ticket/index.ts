// Envia o PDF das cortesias por e-mail (Resend) e WhatsApp (Evolution API) após a emissão.
// Falhas de entrega nunca desfazem a cortesia: sempre responde 200 com o resultado de cada canal.
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { createClient } from "npm:@supabase/supabase-js@2";
import { z } from "npm:zod@3.25.76";
import { EMAIL_FOOTER_HTML, SUPPORT_EMAIL } from "../_shared/emailFooter.ts";
import { generateCourtesyTicketsPdf } from "../_shared/ticketPdf.ts";
import { sendTicketPdfWhatsapp } from "../_shared/whatsapp.ts";
import { allowByRateLimit } from "../_shared/security.ts";

const TICKETS_URL = "https://www.easyticket.dev.br/tickets";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const BodySchema = z.object({
  ticket_ids: z.array(z.string().uuid()).min(1).max(20),
  event_id: z.string().uuid(),
  guest_name: z.string().trim().min(2).max(100),
  guest_email: z.string().trim().email().max(254),
  guest_cpf: z.string().max(18).optional(),
  guest_phone: z.string().max(20).optional().nullable(),
  courtesy_type: z.enum(["organizer", "admin"]),
});

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Não autenticado" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
    const { data: claims, error: authError } = await userClient.auth.getClaims(authHeader.replace("Bearer ", ""));
    if (authError || !claims?.claims) return json({ error: "Sessão inválida" }, 401);

    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    const body = parsed.data;

    const permission = body.courtesy_type === "admin"
      ? await userClient.rpc("is_platform_owner")
      : await userClient.rpc("can_issue_courtesy", { _event_id: body.event_id });
    if (permission.error || permission.data !== true) return json({ error: "Não autorizado" }, 403);

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const phone = body.guest_phone?.replace(/\D/g, "") || null;

    // Limite por quem emite: evita usar a plataforma para disparar e-mails/WhatsApp em massa.
    if (!(await allowByRateLimit(admin, `courtesy:${claims.claims.sub}`, 60, 3600))) {
      return json({ success: false, email_sent: false, whatsapp_sent: false, error: "Muitos envios em pouco tempo. Tente de novo em alguns minutos." }, 429);
    }

    let pdf = null;
    try {
      pdf = await generateCourtesyTicketsPdf(admin, body.ticket_ids, body.event_id, phone, {
        courtesyType: body.courtesy_type,
        guestEmail: body.guest_email,
      });
      console.log(`🎁 [COURTESY PDF] ${pdf?.ticketCount ?? 0} page(s)`);
    } catch (e) {
      console.error("🎁 [COURTESY PDF] Error:", e);
    }
    if (!pdf) return json({ success: false, email_sent: false, whatsapp_sent: false, error: "Ingressos de cortesia não encontrados." });

    let emailSent = false;
    try {
      const key = Deno.env.get("RESEND_API_KEY");
      if (!key) throw new Error("RESEND_API_KEY ausente");
      const html = `
        <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;background:#fff;">
          <div style="background:#1e293b;padding:32px 24px;border-radius:12px 12px 0 0;text-align:center;">
            <h1 style="color:#fff;margin:0;font-size:26px;">🎁 EasyTicket</h1>
            <p style="color:#cbd5e1;margin:8px 0 0;font-size:15px;">Você recebeu um ingresso cortesia!</p>
          </div>
          <div style="padding:32px 24px;">
            <h2 style="color:#1e293b;margin:0 0 12px;font-size:22px;">Olá, ${esc(body.guest_name)}!</h2>
            <p style="color:#64748b;margin:0 0 24px;font-size:15px;line-height:1.6;">Você recebeu <strong>${pdf.ticketCount} ingresso${pdf.ticketCount === 1 ? "" : "s"} cortesia</strong> para <strong style="color:#1e293b;">${esc(pdf.eventTitle)}</strong>. O PDF com o QR Code está em anexo.</p>
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:20px;">
              <p style="color:#64748b;margin:0 0 6px;font-size:14px;">📅 ${esc(pdf.eventDate)} às ${esc(pdf.eventTime)}</p>
              <p style="color:#64748b;margin:0;font-size:14px;">📍 ${esc(pdf.venue)}</p>
            </div>
            <div style="text-align:center;margin:28px 0 8px;">
              <a href="${TICKETS_URL}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:14px 28px;border-radius:10px;font-weight:600;">Ver meus ingressos</a>
            </div>
          </div>
          ${EMAIL_FOOTER_HTML}
        </div>`;
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: "EasyTicket <contato@easyticket.dev.br>",
          reply_to: SUPPORT_EMAIL,
          to: [body.guest_email.toLowerCase()],
          subject: `🎁 Você recebeu um ingresso cortesia — ${pdf.eventTitle}!`,
          html,
          attachments: [{ filename: pdf.fileName, content: pdf.pdfBase64 }],
        }),
      });
      const text = await res.text();
      console.log(`📧 [COURTESY EMAIL] Resend [${res.status}]: ${text.slice(0, 300)}`);
      emailSent = res.ok;
    } catch (e) {
      console.error("📧 [COURTESY EMAIL] Error:", e);
    }

    let whatsappSent = false;
    if (phone) {
      try {
        const caption = `🎁 *EasyTicket — Ingresso Cortesia!*\n\nEvento: *${pdf.eventTitle}*\nData: ${pdf.eventDate} às ${pdf.eventTime}\nLocal: ${pdf.venue}\n\nSua cortesia com QR Code está no PDF acima. Salve o arquivo no celular para apresentar na portaria (funciona mesmo sem internet).`;
        whatsappSent = await sendTicketPdfWhatsapp(pdf, phone, caption);
        console.log(`📱 [COURTESY WHATSAPP] sent=${whatsappSent}`);
      } catch (e) {
        console.error("📱 [COURTESY WHATSAPP] Error:", e);
      }
    }

    return json({ success: true, email_sent: emailSent, whatsapp_sent: whatsappSent });
  } catch (e) {
    console.error("🎁 [COURTESY] Internal error:", e);
    return json({ success: false, email_sent: false, whatsapp_sent: false });
  }
});
