import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { EMAIL_FOOTER_HTML, SUPPORT_EMAIL } from "../_shared/emailFooter.ts";
import { renderAccountAccessBlock } from "../_shared/firstAccess.ts";
import { maskEmail } from "../_shared/security.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    // Função interna: somente o backend que acabou de criar a conta pode solicitar este e-mail.
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceKey || req.headers.get("Authorization") !== `Bearer ${serviceKey}`) {
      return new Response(JSON.stringify({ error: "Não autorizado" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { email, name, tempPassword } = await req.json();
    if (
      typeof email !== "string" || !/^\S+@\S+\.\S+$/.test(email) ||
      typeof tempPassword !== "string" || !/^Easy\d{4}$/.test(tempPassword)
    ) {
      return new Response(JSON.stringify({ error: "E-mail e senha provisória válidos são obrigatórios" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const displayName = escapeHtml(typeof name === "string" && name.trim() ? name.trim() : "cliente");
    const accessBlock = renderAccountAccessBlock({ isNewUser: true, tempPassword });
    const emailHtml = `
      <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff;">
        <div style="background: #1e293b; padding: 32px 24px; border-radius: 12px 12px 0 0; text-align: center;">
          <h1 style="color: #ffffff; margin: 0; font-size: 28px;">🎫 EasyTicket</h1>
          <p style="color: #cbd5e1; margin: 8px 0 0; font-size: 15px;">Seu primeiro acesso está pronto!</p>
        </div>
        <div style="padding: 32px 24px;">
          <h2 style="color: #1e293b; margin: 0 0 8px; font-size: 22px;">Olá, ${displayName}! 👋</h2>
          <p style="color: #64748b; margin: 0; font-size: 15px; line-height: 1.6;">
            Sua conta no <strong style="color: #1e293b;">EasyTicket</strong> foi criada durante sua compra. Use a senha provisória abaixo para entrar e ver seus ingressos.
          </p>
          ${accessBlock}
          <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #e2e8f0;">
            <p style="color: #94a3b8; font-size: 13px; margin: 0; line-height: 1.5;">Se você não fez esta compra, fale com nosso suporte.</p>
          </div>
        </div>
        ${EMAIL_FOOTER_HTML}
      </div>
    `;

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!resendApiKey) {
      console.error("❌ RESEND_API_KEY not configured");
      return new Response(JSON.stringify({ error: "Email service not configured" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "EasyTicket <contato@easyticket.dev.br>",
        reply_to: SUPPORT_EMAIL,
        to: [email],
        subject: "🎫 Bem-vindo ao EasyTicket — Sua senha provisória",
        html: emailHtml,
      }),
    });

    if (!resendRes.ok) {
      const errBody = await resendRes.text();
      console.error(`❌ Resend error [${resendRes.status}]:`, errBody);
      return new Response(JSON.stringify({ success: false, email_sent: false, error: errBody }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const resendData = await resendRes.json();
    console.log(`✅ Welcome email sent to ${maskEmail(email)}, Resend ID: ${resendData.id}`);
    return new Response(JSON.stringify({ success: true, email_sent: true, resend_id: resendData.id }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("❌ send-welcome-email error:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
