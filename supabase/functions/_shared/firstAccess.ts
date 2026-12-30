export const OFFICIAL_SITE_URL = "https://www.easyticket.dev.br";
export const AUTH_URL = `${OFFICIAL_SITE_URL}/auth`;
export const TICKETS_URL = `${OFFICIAL_SITE_URL}/tickets`;

interface AuthUser {
  id: string;
  email?: string | null;
}

interface AuthError {
  message: string;
}

export interface GuestAccountAdmin {
  auth: {
    admin: {
      listUsers: (options: { page: number; perPage: number }) => Promise<{
        data: { users: AuthUser[] };
        error: AuthError | null;
      }>;
      createUser: (input: {
        email: string;
        password: string;
        email_confirm: boolean;
        user_metadata: {
          full_name: string;
          cpf?: string;
          phone?: string;
        };
      }) => Promise<{
        data: { user: AuthUser | null };
        error: AuthError | null;
      }>;
    };
  };
}

export interface GuestAccountInput {
  email: string;
  fullName: string;
  cpf?: string | null;
  phone?: string | null;
}

export interface GuestAccountResult {
  userId: string;
  isNewUser: boolean;
  tempPassword: string | null;
}

/**
 * Alfabeto da senha provisória: 32 símbolos sem os que se confundem ao ler (0/O, 1/I). 32 cabe
 * exatamente em 5 bits, então cada byte aleatório vira um símbolo sem viés.
 */
export const TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * Senha de primeiro acesso: "Easy-" + 3 blocos de 4 símbolos (ex.: Easy-K7QM-4XTP-9HCV), ~60 bits.
 * Antes era "Easy" + 4 dígitos (10 mil combinações), que dava para adivinhar por tentativa.
 */
export function generateTemporaryPassword(): string {
  const random = new Uint8Array(12);
  crypto.getRandomValues(random);
  const symbols = Array.from(random, (byte) => TEMP_PASSWORD_ALPHABET[byte & 31]);
  return `Easy-${symbols.slice(0, 4).join("")}-${symbols.slice(4, 8).join("")}-${symbols.slice(8, 12).join("")}`;
}

/** Busca paginada para não perder usuários recorrentes depois dos primeiros mil registros. */
export async function findAuthUserByEmail(
  admin: GuestAccountAdmin,
  email: string,
): Promise<AuthUser | null> {
  const normalizedEmail = email.trim().toLowerCase();
  for (let page = 1; page <= 100; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(error.message);
    const existing = data.users.find((user) => user.email?.trim().toLowerCase() === normalizedEmail);
    if (existing) return existing;
    if (data.users.length < 1000) return null;
  }
  return null;
}

/**
 * Cria o acesso somente quando o e-mail ainda não existe. A senha provisória é gerada uma única
 * vez, usada na criação e devolvida apenas para o envio transacional; contas existentes nunca a
 * recebem e nunca têm sua senha substituída.
 */
export async function getOrCreateGuestAccount(
  admin: GuestAccountAdmin,
  input: GuestAccountInput,
): Promise<GuestAccountResult> {
  const email = input.email.trim().toLowerCase();
  const existing = await findAuthUserByEmail(admin, email);
  if (existing) return { userId: existing.id, isNewUser: false, tempPassword: null };

  const tempPassword = generateTemporaryPassword();
  const cleanCpf = input.cpf?.replace(/\D/g, "") || undefined;
  const cleanPhone = input.phone?.replace(/\D/g, "") || undefined;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: tempPassword,
    email_confirm: true,
    user_metadata: {
      full_name: input.fullName.trim(),
      cpf: cleanCpf,
      phone: cleanPhone,
    },
  });

  if (!error && data.user) {
    return { userId: data.user.id, isNewUser: true, tempPassword };
  }

  // Outra requisição pode ter criado a conta entre a busca e a criação. Nesse caso, nunca troca
  // a senha nem apresenta a senha gerada nesta tentativa como credencial válida.
  const concurrentlyCreated = await findAuthUserByEmail(admin, email);
  if (concurrentlyCreated) {
    return { userId: concurrentlyCreated.id, isNewUser: false, tempPassword: null };
  }
  throw new Error(error?.message || "Não foi possível criar a conta do comprador.");
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);

interface AccessBlockInput {
  isNewUser: boolean;
  tempPassword: string | null;
  buttonLabel?: string;
  buttonUrl?: string;
}

/** Bloco de primeiro acesso/recorrência compartilhado pelos e-mails transacionais. */
export function renderAccountAccessBlock({
  isNewUser,
  tempPassword,
  buttonLabel = "Acessar meus ingressos",
  buttonUrl = AUTH_URL,
}: AccessBlockInput): string {
  const safeLabel = escapeHtml(buttonLabel);
  const safeUrl = escapeHtml(buttonUrl);
  if (isNewUser && tempPassword) {
    return `
      <div style="margin-top: 20px; background: #fffbeb; border: 1px solid #fbbf24; border-radius: 10px; padding: 20px; text-align: center;">
        <p style="color: #92400e; font-size: 14px; font-weight: 600; margin: 0 0 8px;">Sua conta foi criada automaticamente</p>
        <p style="color: #78716c; font-size: 13px; line-height: 1.5; margin: 0 0 12px;">Use a senha provisória abaixo para acessar seus ingressos. Recomendamos alterá-la após o primeiro acesso.</p>
        <div style="background: #ffffff; border: 2px dashed #f59e0b; border-radius: 8px; padding: 12px; margin-bottom: 16px;">
          <span style="font-family: monospace; font-size: 22px; font-weight: 700; color: #1e293b; letter-spacing: 2px;">${escapeHtml(tempPassword)}</span>
        </div>
        <a href="${safeUrl}" style="display: inline-block; background: #1e293b; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 14px;">${safeLabel} →</a>
      </div>`;
  }

  return `
    <div style="margin-top: 20px; background: #f0fdf4; border: 1px solid #86efac; border-radius: 10px; padding: 20px; text-align: center;">
      <p style="color: #166534; font-size: 14px; font-weight: 600; margin: 0 0 8px;">Você já possui uma conta no EasyTicket. Acesse usando sua senha cadastrada.</p>
      <a href="${safeUrl}" style="display: inline-block; background: #1e293b; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 14px;">${safeLabel} →</a>
    </div>`;
}
