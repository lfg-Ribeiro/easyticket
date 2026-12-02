// Finds or creates an Asaas customer with notifications disabled
// (blocks Asaas "taxa de mensageria" for new and existing customers).
export interface SilentCustomerInput {
  baseUrl: string;
  apiKey: string;
  cpf: string;
  name: string;
  email?: string | null;
  mobilePhone?: string | null;
}

export type SilentCustomerResult =
  | { ok: true; id: string }
  | { ok: false; message: string; details?: unknown };

const errMsg = (data: any, fallback: string) =>
  data?.errors?.[0]?.description || fallback;

export async function getOrCreateSilentCustomer(
  input: SilentCustomerInput,
): Promise<SilentCustomerResult> {
  const cpf = input.cpf.replace(/\D/g, "");
  const phone = input.mobilePhone ? input.mobilePhone.replace(/\D/g, "") : "";
  const headers = { "Content-Type": "application/json", access_token: input.apiKey };
  const profile: Record<string, unknown> = { name: input.name, notificationDisabled: true };
  if (input.email) profile.email = input.email;
  if (phone) profile.mobilePhone = phone;

  const lookup = await fetch(`${input.baseUrl}/customers?cpfCnpj=${cpf}`, { headers });
  const lookupData = await lookup.json().catch(() => ({}));
  if (!lookup.ok) {
    console.error("Asaas customer lookup error:", lookupData);
    return { ok: false, message: errMsg(lookupData, "Falha ao consultar cliente no Asaas"), details: lookupData };
  }

  const existing = lookupData?.data?.[0];
  if (existing?.id) {
    if (existing.notificationDisabled !== true) {
      const upd = await fetch(`${input.baseUrl}/customers/${existing.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify(profile),
      });
      const updData = await upd.json().catch(() => ({}));
      if (!upd.ok) {
        console.error("Asaas customer silence error:", updData);
        return { ok: false, message: errMsg(updData, "Falha ao atualizar cliente no Asaas"), details: updData };
      }
      console.log("🔕 Asaas customer silenced:", existing.id);
    }
    return { ok: true, id: existing.id };
  }

  const res = await fetch(`${input.baseUrl}/customers`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...profile, cpfCnpj: cpf }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.id) {
    console.error("Asaas customer create error:", data);
    return { ok: false, message: errMsg(data, "Falha ao validar cliente no Asaas"), details: data };
  }
  return { ok: true, id: data.id };
}
