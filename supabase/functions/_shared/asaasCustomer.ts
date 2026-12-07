// Cliente Asaas SEMPRE com notificações desativadas (bloqueia a "taxa de mensageria" de R$ 0,99
// por SMS/WhatsApp/robô de voz) — vale para PIX e Cartão.
//
// Regras:
//  - Cliente novo: POST /customers com notificationDisabled: true.
//  - Cliente existente: PUT /customers/{id} com notificationDisabled: true sempre que ele não
//    estiver silenciado OU quando o telefone/e-mail informado agora for diferente do cadastrado
//    (assim o Asaas nunca fica com um contato novo "ativo").
//  - CPF com cadastros duplicados no Asaas: todos são silenciados, não só o primeiro.
//  - Se o Asaas não confirmar o silêncio do cliente usado na cobrança, a cobrança NÃO é criada.
//  - Depois da cobrança, ensureCustomerSilenced() confere de novo (o cartão envia
//    creditCardHolderInfo, que pode mexer no cadastro).
//
// Arquivo sem dependências do Deno: também é testado no Vitest (src/test/asaas-customer.test.ts).

export interface SilentCustomerInput {
  baseUrl: string;
  apiKey: string;
  cpf: string;
  name: string;
  email?: string | null;
  mobilePhone?: string | null;
  /** Só para testes. */
  fetchImpl?: typeof fetch;
}

export type SilentCustomerResult =
  | {
      ok: true;
      id: string;
      /** Telefone (só dígitos, DDD + número) que ficou no cadastro silenciado. */
      mobilePhone: string | null;
      /** E-mail que ficou no cadastro silenciado. */
      email: string | null;
    }
  | { ok: false; message: string; details?: unknown };

interface AsaasCustomer {
  id?: string;
  notificationDisabled?: boolean;
  mobilePhone?: string | null;
  phone?: string | null;
  email?: string | null;
  deleted?: boolean;
  [key: string]: unknown;
}

const errMsg = (data: unknown, fallback: string) =>
  (data as { errors?: { description?: string }[] } | null)?.errors?.[0]?.description || fallback;

const digits = (value: unknown) => (typeof value === "string" ? value.replace(/\D/g, "") : "");

/**
 * Telefone brasileiro só com dígitos, sem o código do país: "+55 (45) 92002-5315" -> "45920025315".
 * Vazio quando não há telefone utilizável.
 */
export function normalizeBrPhone(value: unknown): string {
  let phone = digits(value);
  if (phone.length > 11 && phone.startsWith("55")) phone = phone.slice(2);
  return phone.length >= 10 && phone.length <= 11 ? phone : "";
}

const sameEmail = (a: unknown, b: unknown) =>
  typeof a === "string" && typeof b === "string" && a.trim().toLowerCase() === b.trim().toLowerCase();

const storedPhone = (customer: AsaasCustomer) => normalizeBrPhone(customer.mobilePhone) || normalizeBrPhone(customer.phone);

function readJson(res: Response) {
  return res.json().catch(() => ({}));
}

/** O cadastro precisa de PUT? (não silenciado, ou telefone/e-mail novo) */
export function customerNeedsUpdate(existing: AsaasCustomer, phone: string, email: string | null | undefined): boolean {
  if (existing.notificationDisabled !== true) return true;
  if (phone && normalizeBrPhone(existing.mobilePhone) !== phone) return true;
  if (email && !sameEmail(existing.email, email)) return true;
  return false;
}

export async function getOrCreateSilentCustomer(input: SilentCustomerInput): Promise<SilentCustomerResult> {
  const http = input.fetchImpl ?? fetch;
  const cpf = digits(input.cpf);
  const phone = normalizeBrPhone(input.mobilePhone);
  const email = input.email?.trim() || null;
  const headers = { "Content-Type": "application/json", access_token: input.apiKey };

  // Sempre com notificationDisabled: true (POST e PUT)
  const profile: Record<string, unknown> = { name: input.name, notificationDisabled: true };
  if (email) profile.email = email;
  if (phone) profile.mobilePhone = phone;

  const lookup = await http(`${input.baseUrl}/customers?cpfCnpj=${cpf}`, { headers });
  const lookupData = await readJson(lookup);
  if (!lookup.ok) {
    console.error("Asaas customer lookup error:", lookupData);
    return { ok: false, message: errMsg(lookupData, "Falha ao consultar cliente no Asaas"), details: lookupData };
  }

  const found: AsaasCustomer[] = (Array.isArray(lookupData?.data) ? lookupData.data : []).filter(
    (c: AsaasCustomer) => c?.id && c.deleted !== true,
  );
  const existing = found[0];

  if (existing) {
    let saved: AsaasCustomer = existing;
    if (customerNeedsUpdate(existing, phone, email)) {
      const upd = await http(`${input.baseUrl}/customers/${existing.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify(profile),
      });
      const updData = await readJson(upd);
      if (!upd.ok) {
        console.error("Asaas customer silence error:", updData);
        return { ok: false, message: errMsg(updData, "Falha ao atualizar cliente no Asaas"), details: updData };
      }
      if (updData?.notificationDisabled === false) {
        // Nunca cobra um cliente que o Asaas diz que continua recebendo notificações
        console.error("🚫 Asaas não desativou as notificações do cliente:", existing.id);
        return { ok: false, message: "Não foi possível desativar as notificações do cliente no Asaas", details: updData };
      }
      saved = { ...existing, ...profile, ...updData };
      console.log("🔕 Asaas customer silenced/updated:", existing.id);
    }

    // Cadastros duplicados do mesmo CPF: silencia todos (best-effort, não bloqueia a cobrança)
    for (const dup of found.slice(1)) {
      if (dup.notificationDisabled === true) continue;
      try {
        const res = await http(`${input.baseUrl}/customers/${dup.id}`, {
          method: "PUT",
          headers,
          body: JSON.stringify({ notificationDisabled: true }),
        });
        if (res.ok) console.log("🔕 Asaas duplicate customer silenced:", dup.id);
        else console.warn("⚠️ Asaas duplicate customer silence failed:", dup.id, await readJson(res));
      } catch (err) {
        console.warn("⚠️ Asaas duplicate customer silence error:", dup.id, err);
      }
    }

    return {
      ok: true,
      id: existing.id as string,
      mobilePhone: phone || storedPhone(saved) || null,
      email: email || (typeof saved.email === "string" && saved.email) || null,
    };
  }

  const res = await http(`${input.baseUrl}/customers`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...profile, cpfCnpj: cpf }),
  });
  const data = await readJson(res);
  if (!res.ok || !data?.id) {
    console.error("Asaas customer create error:", data);
    return { ok: false, message: errMsg(data, "Falha ao validar cliente no Asaas"), details: data };
  }
  if (data.notificationDisabled === false) {
    // Reforço: alguns cadastros voltam ativos; desliga antes de qualquer cobrança
    const silenced = await ensureCustomerSilenced({ baseUrl: input.baseUrl, apiKey: input.apiKey, customerId: data.id, fetchImpl: http });
    if (!silenced) {
      return { ok: false, message: "Não foi possível desativar as notificações do cliente no Asaas", details: data };
    }
  }
  return { ok: true, id: data.id, mobilePhone: phone || null, email };
}

/**
 * Confere o cadastro e reforça notificationDisabled: true se ele tiver voltado a ficar ativo
 * (ex.: depois de uma cobrança no cartão com creditCardHolderInfo). Nunca lança.
 */
export async function ensureCustomerSilenced(input: {
  baseUrl: string;
  apiKey: string;
  customerId: string;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const http = input.fetchImpl ?? fetch;
  const headers = { "Content-Type": "application/json", access_token: input.apiKey };
  try {
    const res = await http(`${input.baseUrl}/customers/${input.customerId}`, { headers });
    const customer = await readJson(res);
    if (res.ok && customer?.notificationDisabled === true) return true;

    const upd = await http(`${input.baseUrl}/customers/${input.customerId}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ notificationDisabled: true }),
    });
    const updData = await readJson(upd);
    if (upd.ok && updData?.notificationDisabled !== false) {
      console.log("🔕 Asaas customer re-silenced:", input.customerId);
      return true;
    }
    console.error("🚫 Asaas customer could not be re-silenced:", input.customerId, updData);
    return false;
  } catch (err) {
    console.error("🚫 Asaas ensureCustomerSilenced error:", input.customerId, err);
    return false;
  }
}
