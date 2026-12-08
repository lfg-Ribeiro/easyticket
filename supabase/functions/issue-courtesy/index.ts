import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { createClient } from "npm:@supabase/supabase-js@2";
import { z } from "npm:zod@3.25.76";
import { EMAIL_FOOTER_HTML, SUPPORT_EMAIL } from "../_shared/emailFooter.ts";
import {
  AUTH_URL,
  getOrCreateGuestAccount,
  renderAccountAccessBlock,
  TICKETS_URL,
} from "../_shared/firstAccess.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const BodySchema = z.object({
  courtesy_type: z.enum(["admin", "organizer"]),
  event_id: z.string().uuid(),
  guest_name: z.string().trim().min(2).max(100),
  guest_email: z.string().trim().email().max(254),
  guest_cpf: z.string().min(11).max(18),
  quantity: z.number().int().min(1).max(20),
});

function isValidCpf(value: string): boolean {
  const cpf = value.replace(/\D/g, "");
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index++) sum += Number(cpf[index]) * (length + 1 - index);
    const result = (sum * 10) % 11;
    return result === 10 ? 0 : result;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

const escapeHtml = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Não autenticado", code: "401" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const userClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await userClient.auth.getUser();
    if (authError || !user) return json({ error: "Sessão inválida", code: "401" }, 401);

    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return json({ error: "Dados da cortesia inválidos.", code: "22023" }, 400);
    }
    const body = parsed.data;
    const guestEmail = body.guest_email.toLowerCase();
    const guestCpf = body.guest_cpf.replace(/\D/g, "");
    if (!isValidCpf(guestCpf)) {
      return json({ error: "CPF do convidado inválido", code: "22023", field: "cpf" }, 400);
    }

    // As mesmas funções de autorização das RPCs originais são verificadas antes de criar uma
    // conta. A RPC de emissão abaixo repete a verificação no momento da gravação.
    const permission = body.courtesy_type === "admin"
      ? await userClient.rpc("is_platform_owner")
      : await userClient.rpc("can_issue_courtesy", { _event_id: body.event_id });
    if (permission.error || permission.data !== true) {
      return json({ error: "Não autorizado", code: "42501" }, 403);
    }

    const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: event, error: eventError } = await admin
      .from("events")
      .select("id, title, event_date, event_time, venue")
      .eq("id", body.event_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (eventError || !event) return json({ error: "Evento não encontrado", code: "P0002" }, 404);

    let account;
    try {
      account = await getOrCreateGuestAccount(admin, {
        email: guestEmail,
        fullName: body.guest_name,
        cpf: guestCpf,
      });
    } catch (accountError) {
      console.error("❌ [CORTESIA] Falha ao localizar/criar acesso:", accountError);
      return json({ error: "Não foi possível preparar o acesso do convidado." }, 400);
    }

    const rpcName = body.courtesy_type === "admin" ? "issue_admin_courtesy" : "issue_organizer_courtesy";
    const { data: issued, error: issueError } = await userClient.rpc(rpcName, {
      p_event_id: body.event_id,
      p_guest_name: body.guest_name,
      p_guest_email: guestEmail,
      p_guest_cpf: guestCpf,
      p_quantity: body.quantity,
    });
    if (issueError || !issued) {
      const code = String((issueError as { code?: string } | null)?.code ?? "");
      const status = code === "42501" ? 403 : code === "P0002" ? 404 : code === "22023" ? 400 : 500;
      return json({
        error: (issueError as { message?: string } | null)?.message || "Não foi possível emitir a cortesia.",
        code: code || undefined,
      }, status);
    }

    const result = issued as {
      issued: number;
      ticket_ids?: string[];
      qr_codes: string[];
    };
    const ticketIds = Array.isArray(result.ticket_ids) ? result.ticket_ids : [];
    if (ticketIds.length > 0) {
      // Garante o vínculo ao e-mail informado mesmo quando outro perfil possui o mesmo CPF.
      const { error: linkError } = await admin
        .from("tickets")
        .update({ user_id: account.userId })
        .in("id", ticketIds);
      if (linkError) {
        console.error("❌ [CORTESIA] Ingressos emitidos sem vínculo:", linkError);
        return json({ error: "A cortesia foi criada, mas o vínculo da conta falhou. Contate o suporte antes de emitir novamente." }, 500);
      }
    }

    let emailSent = false;
    let emailError: string | null = null;
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    // Conta existente: o PDF da cortesia (send-courtesy-ticket) já é o aviso; só contas novas
    // recebem este e-mail extra com a senha provisória.
    if (!account.isNewUser) {
      emailSent = true;
    } else if (!resendApiKey) {
      emailError = "Serviço de e-mail não configurado.";
    } else {
      const accessBlock = renderAccountAccessBlock({
        isNewUser: account.isNewUser,
        tempPassword: account.tempPassword,
        buttonLabel: "Ver minha cortesia",
        buttonUrl: account.isNewUser ? AUTH_URL : TICKETS_URL,
      });
      const emailHtml = `
        <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff;">
          <div style="background: #1e293b; padding: 32px 24px; border-radius: 12px 12px 0 0; text-align: center;">
            <h1 style="color: #ffffff; margin: 0; font-size: 26px;">🎫 EasyTicket</h1>
            <p style="color: #cbd5e1; margin: 8px 0 0; font-size: 15px;">Você recebeu uma cortesia!</p>
          </div>
          <div style="padding: 32px 24px;">
            <h2 style="color: #1e293b; margin: 0 0 12px; font-size: 22px;">Olá, ${escapeHtml(body.guest_name)}!</h2>
            <p style="color: #64748b; margin: 0 0 24px; font-size: 15px; line-height: 1.6;">Você recebeu <strong>${result.issued} ingresso${result.issued === 1 ? "" : "s"} cortesia</strong> para <strong style="color: #1e293b;">${escapeHtml(event.title)}</strong>.</p>
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px;">
              <p style="color: #64748b; margin: 0 0 6px; font-size: 14px;">📅 ${escapeHtml(event.event_date)} às ${escapeHtml(event.event_time)}</p>
              <p style="color: #64748b; margin: 0; font-size: 14px;">📍 ${escapeHtml(event.venue)}</p>
            </div>
            ${accessBlock}
          </div>
          ${EMAIL_FOOTER_HTML}
        </div>`;
      try {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: "EasyTicket <contato@easyticket.dev.br>",
            reply_to: SUPPORT_EMAIL,
            to: [guestEmail],
            subject: `🎫 Você recebeu uma cortesia - ${event.title}`,
            html: emailHtml,
          }),
        });
        const responseBody = await response.text();
        if (!response.ok) {
          console.error(`❌ [CORTESIA] Resend [${response.status}]: ${responseBody}`);
          emailError = "Não foi possível enviar o e-mail da cortesia.";
        } else {
          emailSent = true;
        }
      } catch (sendError) {
        console.error("❌ [CORTESIA] Erro ao enviar e-mail:", sendError);
        emailError = "Não foi possível enviar o e-mail da cortesia.";
      }
    }

    return json({
      ...result,
      user_linked: true,
      account_created: account.isNewUser,
      email_sent: emailSent,
      email_error: emailError,
    });
  } catch (error) {
    console.error("❌ [CORTESIA] Erro interno:", error);
    return json({ error: "Não foi possível emitir a cortesia. Tente novamente." }, 500);
  }
});
