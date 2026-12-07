import { ensureCustomerSilenced, getOrCreateSilentCustomer, normalizeBrPhone } from "../_shared/asaasCustomer.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendMetaPurchase } from "../_shared/metaCapi.ts";
import { EMAIL_FOOTER_HTML, SUPPORT_EMAIL } from "../_shared/emailFooter.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

function getSupabaseAdmin() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
}

function generateTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let result = "";
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `Easy${result}!`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const {
      amount: clientAmount,
      customer_cpf,
      customer_name,
      customer_email,
      customer_phone,
      holder_name,
      number,
      expiry_month,
      expiry_year,
      ccv,
      event_id,
      quantity,
      buyer_cpf,
      order_id,
    } = await req.json();

    console.log(
      "💳 [CARD] Received request. order_id:",
      order_id,
      "email:",
      customer_email,
    );

    if (
      !order_id ||
      !customer_cpf ||
      !customer_name ||
      !holder_name ||
      !number ||
      !expiry_month ||
      !expiry_year ||
      !ccv
    ) {
      return new Response(
        JSON.stringify({ error: "Missing required fields for card payment" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const supabaseAdmin = getSupabaseAdmin();

    // O valor cobrado vem SEMPRE do pedido no banco (preços dos lotes de cada setor + taxa,
    // calculados pela RPC reserve_order_items), nunca do front.
    const { data: dbOrder, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("id, total_amount, payment_status, buyer_email, buyer_phone")
      .eq("id", order_id)
      .maybeSingle();

    if (orderErr || !dbOrder) {
      return new Response(JSON.stringify({ error: "Pedido não encontrado" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (dbOrder.payment_status !== "pending") {
      return new Response(
        JSON.stringify({
          error:
            "Este pedido não está mais aguardando pagamento. Atualize a página.",
        }),
        {
          status: 409,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }
    const amount = Number(dbOrder.total_amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return new Response(
        JSON.stringify({ error: "Valor do pedido inválido" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }
    if (
      clientAmount !== undefined &&
      Math.abs(Number(clientAmount) - amount) >= 0.01
    ) {
      console.warn(
        `⚠️ [CARD] Valor do front (${clientAmount}) difere do pedido (${amount}); cobrando o do pedido.`,
      );
    }

    // ── Guest user creation (single temp password) ──
    let guestUserId: string | null = null;
    let isNewUser = false;
    const tempPassword = generateTempPassword();

    if (customer_email) {
      try {
        const cleanCpf = customer_cpf ? customer_cpf.replace(/\D/g, "") : null;
        const cleanPhone = customer_phone
          ? customer_phone.replace(/\D/g, "")
          : null;

        const { data: newUser, error: createError } =
          await supabaseAdmin.auth.admin.createUser({
            email: customer_email,
            password: tempPassword,
            email_confirm: true,
            user_metadata: {
              full_name: customer_name,
              cpf: cleanCpf || undefined,
              phone: cleanPhone || undefined,
            },
          });

        if (createError) {
          console.log(`👤 [CARD GUEST] User ${customer_email} already exists`);
          const { data: existingUsers } =
            await supabaseAdmin.auth.admin.listUsers();
          const existingUser = existingUsers?.users?.find(
            (u: any) => u.email?.toLowerCase() === customer_email.toLowerCase(),
          );
          if (existingUser) {
            guestUserId = existingUser.id;
          }
        } else if (newUser?.user) {
          isNewUser = true;
          guestUserId = newUser.user.id;
          console.log(`🔑 [CARD GUEST] Created user ${customer_email}`);
        }
      } catch (userErr) {
        console.error("Card guest user flow error:", userErr);
      }
    }

    const asaasApiKey = Deno.env.get("ASAAS_API_KEY");
    const isProduction = Deno.env.get("ASAAS_PRODUCTION") === "true";
    const baseUrl = isProduction
      ? "https://api.asaas.com/v3"
      : "https://sandbox.asaas.com/api/v3";

    if (!asaasApiKey) {
      console.log(
        "💳 [MOCK CARD] ASAAS_API_KEY not configured. Simulating card payment.",
      );

      if (order_id) {
        const { error: updateErr } = await supabaseAdmin
          .from("orders")
          .update({ payment_status: "confirmed" })
          .eq("id", order_id);
        console.log(
          "✅ [MOCK] Order update result. Error:",
          updateErr || "NONE",
        );
      }

      const emailResult = order_id
        ? await sendConfirmationEmail(
            supabaseAdmin,
            order_id,
            isNewUser,
            isNewUser ? tempPassword : null,
          )
        : { sent: false, error: "no order_id" };

      return new Response(
        JSON.stringify({
          success: true,
          mock: true,
          payment_id: `pay_card_mock_${Date.now().toString(36)}`,
          status: "CONFIRMED",
          confirmed: true,
          email_success: emailResult.sent,
          email_error: emailResult.error || null,
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // 1. Cliente SEMPRE silenciado (notificationDisabled: true) ANTES da cobrança, com o telefone e
    //    o e-mail reais do comprador (do formulário ou, se faltar, do pedido no banco). Assim o
    //    creditCardHolderInfo abaixo usa exatamente o mesmo contato já silenciado.
    const buyerPhone = normalizeBrPhone(customer_phone) || normalizeBrPhone(dbOrder.buyer_phone);
    const buyerEmail = (customer_email || dbOrder.buyer_email || "").trim() || null;
    const customerResult = await getOrCreateSilentCustomer({
      baseUrl,
      apiKey: asaasApiKey,
      cpf: customer_cpf,
      name: customer_name,
      email: buyerEmail,
      mobilePhone: buyerPhone,
    });
    if (!customerResult.ok) {
      return new Response(
        JSON.stringify({ error: `Asaas: ${customerResult.message}` }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }
    const customerId = customerResult.id;
    const cleanCpf = customer_cpf.replace(/\D/g, "");
    // Mesmo telefone/e-mail do cliente silenciado (nunca um telefone fixo/inventado)
    const holderPhone = customerResult.mobilePhone;
    const holderEmail = customerResult.email;
    if (!holderPhone) {
      return new Response(
        JSON.stringify({ error: "Informe um celular válido com DDD para pagar com cartão." }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    // 2. Create credit card payment
    const today = new Date().toISOString().split("T")[0];
    const cleanCardNumber = number.replace(/\D/g, "");

    const paymentRes = await fetch(`${baseUrl}/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        access_token: asaasApiKey,
      },
      body: JSON.stringify({
        customer: customerId,
        billingType: "CREDIT_CARD",
        value: amount,
        externalReference: order_id,
        dueDate: today,
        description: "Ingresso EasyTicket",
        // Trava dupla contra a taxa de mensageria (o cliente já foi silenciado acima)
        notificationDisabled: true,
        creditCard: {
          holderName: holder_name,
          number: cleanCardNumber,
          expiryMonth: expiry_month,
          expiryYear: expiry_year,
          ccv: ccv,
        },
        creditCardHolderInfo: {
          name: customer_name,
          cpfCnpj: cleanCpf,
          email: holderEmail || undefined,
          postalCode: "01001000",
          addressNumber: "0",
          phone: holderPhone,
          mobilePhone: holderPhone,
        },
      }),
    });

    const paymentData = await paymentRes.json();

    // 3. Reconfere o silêncio do cliente depois da cobrança (o creditCardHolderInfo pode mexer no
    //    cadastro): se voltou a ficar ativo, desliga de novo antes das próximas notificações.
    await ensureCustomerSilenced({ baseUrl, apiKey: asaasApiKey, customerId });

    if (!paymentRes.ok || !paymentData.id) {
      console.error("Asaas card payment error:", paymentData);
      const asaasMsg =
        paymentData?.errors?.[0]?.description ||
        "Falha ao processar pagamento com cartão";
      return new Response(JSON.stringify({ error: `Asaas: ${asaasMsg}` }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log(
      `💳 Card payment ${paymentData.id} status: ${paymentData.status}`,
    );

    const isConfirmed =
      paymentData.status === "CONFIRMED" || paymentData.status === "RECEIVED";

    let emailResult = { sent: false, error: "skipped" };
    if (order_id) {
      const newStatus = isConfirmed ? "confirmed" : "pending";
      const { error: updateErr } = await supabaseAdmin
        .from("orders")
        .update({ payment_status: newStatus, transaction_id: paymentData.id })
        .eq("id", order_id);
      console.log(
        `✅ Order ${order_id} updated to '${newStatus}'. Error:`,
        updateErr || "NONE",
      );

      if (isConfirmed) {
        emailResult = await sendConfirmationEmail(
          supabaseAdmin,
          order_id,
          isNewUser,
          isNewUser ? tempPassword : null,
        );
        await sendMetaPurchase(supabaseAdmin, order_id);
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        payment_id: paymentData.id,
        status: paymentData.status,
        confirmed: isConfirmed,
        email_success: emailResult.sent,
        email_error: emailResult.error || null,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    console.error("Card payment error:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

async function sendConfirmationEmail(
  supabaseAdmin: any,
  orderId: string,
  isNewUser: boolean,
  tempPassword: string | null,
): Promise<{ sent: boolean; error: string }> {
  try {
    console.log("📧 [CARD EMAIL] Starting email flow for order:", orderId);

    const { data: order, error: fetchErr } = await supabaseAdmin
      .from("orders")
      .select("*, events(*)")
      .eq("id", orderId)
      .single();

    if (fetchErr || !order) {
      console.error("❌ [CARD EMAIL] Order fetch failed:", fetchErr);
      return {
        sent: false,
        error: `Order not found: ${fetchErr?.message ?? "unknown"}`,
      };
    }

    const event = (order as any).events;
    const resendApiKey = Deno.env.get("RESEND_API_KEY");

    if (!resendApiKey) {
      console.log(
        "📧 [CARD EMAIL MOCK] Sem RESEND_API_KEY. Would send to:",
        order.buyer_email,
      );
      return { sent: false, error: "RESEND_API_KEY not configured" };
    }

    const loginUrl = "https://www.easyticket.dev.br/auth";

    let guestAccountBlock = "";
    if (isNewUser && tempPassword) {
      guestAccountBlock = `
        <div style="margin-top: 20px; background: #fffbeb; border: 1px solid #fbbf24; border-radius: 10px; padding: 20px; text-align: center;">
          <p style="color: #92400e; font-size: 14px; font-weight: 600; margin: 0 0 8px;">🔐 Sua conta foi criada automaticamente</p>
          <p style="color: #78716c; font-size: 13px; line-height: 1.5; margin: 0 0 12px;">
            Use a senha provisória abaixo para acessar seus ingressos. Recomendamos alterá-la após o primeiro acesso.
          </p>
          <div style="background: #ffffff; border: 2px dashed #f59e0b; border-radius: 8px; padding: 12px; margin-bottom: 16px;">
            <span style="font-family: monospace; font-size: 20px; font-weight: 700; color: #1e293b; letter-spacing: 2px;">${tempPassword}</span>
          </div>
          <a href="${loginUrl}" style="display: inline-block; background: #1e293b; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 14px;">
            Acessar minha conta →
          </a>
        </div>`;
    } else {
      guestAccountBlock = `
        <div style="margin-top: 20px; background: #f0fdf4; border: 1px solid #86efac; border-radius: 10px; padding: 20px; text-align: center;">
          <p style="color: #166534; font-size: 14px; font-weight: 600; margin: 0 0 8px;">✅ Você já possui uma conta no EasyTicket</p>
          <p style="color: #78716c; font-size: 13px; line-height: 1.5; margin: 0 0 12px;">
            Acesse usando sua senha cadastrada para ver seus ingressos.
          </p>
          <a href="${loginUrl}" style="display: inline-block; background: #1e293b; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 14px;">
            Acessar minha conta →
          </a>
        </div>`;
    }

    const emailHtml = `
      <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff;">
        <div style="background: linear-gradient(135deg, #2563eb 0%, #7c3aed 100%); padding: 32px 24px; border-radius: 12px 12px 0 0; text-align: center;">
          <h1 style="color: #ffffff; margin: 0; font-size: 24px;">🎫 EasyTicket</h1>
          <p style="color: rgba(255,255,255,0.9); margin: 8px 0 0; font-size: 14px;">Pagamento confirmado!</p>
        </div>
        <div style="padding: 32px 24px;">
          <h2 style="color: #1e293b; margin: 0 0 8px; font-size: 20px;">Olá, ${order.buyer_name}! 🎉</h2>
          <p style="color: #64748b; margin: 0 0 24px; font-size: 15px; line-height: 1.6;">
            Seu pagamento via cartão para <strong style="color: #1e293b;">${event?.title || "o evento"}</strong> foi confirmado!
          </p>
          <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin-bottom: 24px;">
            <table style="width: 100%; border-collapse: collapse;">
              <tr><td style="padding: 8px 0; color: #64748b; font-size: 14px;">📅 Data</td><td style="padding: 8px 0; color: #1e293b; font-size: 14px; text-align: right; font-weight: 600;">${event?.event_date || ""} às ${event?.event_time || ""}</td></tr>
              <tr><td style="padding: 8px 0; color: #64748b; font-size: 14px;">📍 Local</td><td style="padding: 8px 0; color: #1e293b; font-size: 14px; text-align: right; font-weight: 600;">${event?.venue || ""}</td></tr>
              <tr><td style="padding: 8px 0; color: #64748b; font-size: 14px;">🎫 Ingressos</td><td style="padding: 8px 0; color: #1e293b; font-size: 14px; text-align: right; font-weight: 600;">${order.quantity}x</td></tr>
              <tr><td style="padding: 8px 0; color: #64748b; font-size: 14px;">🆔 Transação</td><td style="padding: 8px 0; color: #1e293b; font-size: 14px; text-align: right; font-weight: 600;">${order.transaction_id || ""}</td></tr>
            </table>
          </div>
          <a href="https://www.easyticket.dev.br/tickets" style="display: block; background: linear-gradient(135deg, #2563eb 0%, #7c3aed 100%); color: #ffffff; padding: 16px 24px; border-radius: 10px; text-decoration: none; font-weight: 700; font-size: 16px; text-align: center;">
            Ver Meu QR Code →
          </a>
          ${guestAccountBlock}
        </div>
        ${EMAIL_FOOTER_HTML}
      </div>
    `;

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
        subject: `🎫 Pagamento confirmado - ${event?.title || "seu evento"}!`,
        html: emailHtml,
      }),
    });

    const resendText = await resendRes.text();
    if (resendRes.ok) {
      const resendData = JSON.parse(resendText);
      console.log("✅ [CARD EMAIL] Resend sent. ID:", resendData.id);
      return { sent: true, error: "" };
    } else {
      console.error(
        "❌ [CARD EMAIL RESEND ERROR]:",
        resendRes.status,
        resendText,
      );
      return {
        sent: false,
        error: `Resend ${resendRes.status}: ${resendText}`,
      };
    }
  } catch (emailErr) {
    console.error("❌ [CARD EMAIL] Exception:", emailErr);
    return { sent: false, error: String(emailErr) };
  }
}
