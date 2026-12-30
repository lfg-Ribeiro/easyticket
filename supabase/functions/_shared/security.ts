/**
 * Utilitários de segurança compartilhados pelas Edge Functions (sem imports remotos: testados no
 * Vitest em src/test/edge-security.test.ts).
 */

/** Escapa texto para HTML de e-mail (nome do comprador, título do evento etc.). */
export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

/** Nome para exibição vindo do formulário: sem tags, sem caracteres de controle, tamanho limitado. */
export function sanitizeDisplayName(value: unknown, max = 100): string {
  return Array.from(String(value ?? ""), (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 || character === "<" || character === ">" ? " " : character;
  })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** E-mail para log: "jo***@gmail.com" (nunca o endereço inteiro). */
export function maskEmail(email: unknown): string {
  const value = String(email ?? "").trim();
  const at = value.lastIndexOf("@");
  if (at < 1) return value ? "***" : "";
  return `${value.slice(0, Math.min(2, at))}***${value.slice(at)}`;
}

export const onlyDigits = (value: unknown): string => String(value ?? "").replace(/\D/g, "");
const normalizeEmail = (value: unknown): string => String(value ?? "").trim().toLowerCase();

/** Comparação de segredo sem atalho por tamanho de prefixo igual. */
export function timingSafeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

/** Status do Asaas que significam dinheiro recebido (RECEIVED_IN_CASH = baixa manual no painel). */
export const PAID_ASAAS_STATUSES = ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"] as const;
export const isPaidAsaasStatus = (status: unknown): boolean =>
  (PAID_ASAAS_STATUSES as readonly string[]).includes(String(status ?? ""));

/**
 * A cobrança do Asaas é deste pedido? Toda cobrança é criada no servidor (create-pix-payment /
 * create-card-payment) com externalReference = id do pedido e valor lido do banco, então esse é o
 * vínculo confiável — o order_id que chega do navegador sozinho não prova nada.
 */
export function paymentBelongsToOrder(payment: { externalReference?: unknown } | null | undefined, orderId: unknown): boolean {
  const reference = String(payment?.externalReference ?? "").trim();
  const id = String(orderId ?? "").trim();
  return reference !== "" && id !== "" && reference === id;
}

/**
 * Quem está pagando é o comprador do pedido? O checkout grava e-mail e CPF do comprador no pedido;
 * PIX e cartão recebem os mesmos dados do formulário. Sem isso, quem soubesse o id de um pedido
 * alheio poderia gerar cobrança nele, trocar os dados de cobrança no Asaas e puxar os ingressos.
 */
export function buyerMatchesOrder(
  order: { buyer_email?: unknown; buyer_cpf?: unknown },
  input: { email?: unknown; cpf?: unknown },
): boolean {
  const orderEmail = normalizeEmail(order.buyer_email);
  if (orderEmail && normalizeEmail(input.email) !== orderEmail) return false;
  const orderCpf = onlyDigits(order.buyer_cpf);
  if (orderCpf && onlyDigits(input.cpf) !== orderCpf) return false;
  return Boolean(orderEmail || orderCpf);
}

interface RateLimitClient {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * Limite de envios (tabela public.rate_limits, migration 20261230170000). Nunca bloqueia por falha:
 * se a função não existir ou der erro, libera — e-mail transacional não pode parar por isso.
 */
export async function allowByRateLimit(client: RateLimitClient, key: string, max: number, windowSeconds: number): Promise<boolean> {
  try {
    const { data, error } = await client.rpc("check_rate_limit", {
      p_key: key,
      p_max: max,
      p_window_seconds: windowSeconds,
    });
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}

/** Código aleatório em hexadecimal maiúsculo (QR de ingresso etc.). */
export function randomHex(bytes = 4): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Id de cobrança do Asaas (ex.: pay_0_nmeolo2uu3ksvx; no modo de teste, pay_mock_...). */
export const isAsaasPaymentId = (value: unknown): boolean =>
  typeof value === "string" && /^pay_[A-Za-z0-9_]{4,64}$/.test(value);

/** UUID (ids de pedido, evento etc.). */
export const isUuid = (value: unknown): boolean =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
