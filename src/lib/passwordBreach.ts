/**
 * Checagem de senha vazada (Have I Been Pwned — Pwned Passwords), feita no navegador.
 *
 * Privacidade (k-anonymity): a senha nunca sai do aparelho. Só os 5 primeiros caracteres do
 * SHA-1 dela vão para a API; a comparação com o restante acontece aqui. O cabeçalho
 * Add-Padding embaralha o tamanho da resposta.
 *
 * Nunca bloqueia por falha: sem rede, timeout ou API fora do ar, devolve `null` e o cadastro /
 * a troca de senha seguem normalmente. Quando o backend sair do Lovable para um Supabase próprio
 * no plano Pro, dá para ligar também a proteção do servidor (Auth → "Prevent the use of leaked
 * passwords"); esta checagem continua valendo como aviso antecipado.
 */

export const PWNED_RANGE_URL = "https://api.pwnedpasswords.com/range/";
export const BREACHED_PASSWORD_MESSAGE =
  "Esta senha já apareceu em vazamentos de dados conhecidos. Escolha outra senha.";

const DEFAULT_TIMEOUT_MS = 4000;

async function sha1Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

interface Options {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * `true` = a senha aparece em vazamentos conhecidos; `false` = não aparece;
 * `null` = não deu para verificar (seguir sem bloquear).
 */
export async function isPasswordBreached(password: string, options: Options = {}): Promise<boolean | null> {
  if (!password) return null;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function" || !globalThis.crypto?.subtle) return null;

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS) : null;
  try {
    const hash = await sha1Hex(password);
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);
    const res = await fetchImpl(`${PWNED_RANGE_URL}${prefix}`, {
      headers: { "Add-Padding": "true" },
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const body = await res.text();
    for (const line of body.split("\n")) {
      const [candidate, count] = line.trim().split(":");
      // Com Add-Padding, a API inclui linhas falsas com contagem 0: elas não contam como vazamento.
      if (candidate === suffix) return Number(count) > 0;
    }
    return false;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
