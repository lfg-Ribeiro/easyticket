/**
 * Mensagem de erro de uma Edge Function chamada com `supabase.functions.invoke`.
 *
 * Quando a função responde com status != 2xx, o supabase-js devolve `data = null` e um
 * `FunctionsHttpError` cujo `context` é a Response original — a mensagem amigável
 * ({ error: "Setor VIP: restam apenas 2 ingresso(s)…" }) fica no corpo dessa Response.
 */
export async function getFunctionErrorMessage(error: unknown, data: unknown, fallback: string): Promise<string> {
  const fromData = (data as { error?: unknown } | null)?.error;
  if (typeof fromData === "string" && fromData) return fromData;

  const context = (error as { context?: unknown } | null)?.context;
  if (context && typeof (context as Response).json === "function") {
    try {
      const body = await (context as Response).clone().json();
      if (typeof body?.error === "string" && body.error) return body.error;
    } catch {
      /* corpo não é JSON */
    }
  }
  return fallback;
}
