// Single rule for "the money is in" across checkout, the "Já fiz o pagamento"
// button and the post-purchase polling screen.
//
// RECEIVED_IN_CASH is the status Asaas sets when a PIX charge is written off
// manually in the Asaas dashboard, so it must count as paid like RECEIVED and
// CONFIRMED.
export const PAID_ASAAS_STATUSES = ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"] as const;

export type PaymentCheckResult = {
  status?: string | null;
  asaas_status?: string | null;
  confirmed?: boolean | null;
};

export function isPaymentConfirmed(data?: PaymentCheckResult | null): boolean {
  if (!data) return false;
  if (data.confirmed === true) return true;

  return [data.status, data.asaas_status].some(
    (value) =>
      typeof value === "string" &&
      PAID_ASAAS_STATUSES.includes(value.toUpperCase() as (typeof PAID_ASAAS_STATUSES)[number]),
  );
}

// ---------------------------------------------------------------------------
// Fase do pagamento para a tela pós-compra (polling da PurchaseSuccess)
// ---------------------------------------------------------------------------
// check-payment-status devolve { status: "confirmed" | <status do Asaas em minúsculas>, asaas_status }.
//   confirmed — dinheiro recebido (PAID_ASAAS_STATUSES)
//   expired   — PIX venceu sem pagamento (OVERDUE). Pagamento atrasado ainda é reconhecido
//               (o webhook reemite os ingressos), por isso a tela oferece "Verificar agora".
//   failed    — estornado, contestado, em negativação ou cancelado: não adianta continuar.
//   pending   — qualquer outro (PENDING, AWAITING_RISK_ANALYSIS, desconhecido): continua.
export type PaymentPhase = "confirmed" | "pending" | "failed" | "expired";

export const EXPIRED_ASAAS_STATUSES = ["OVERDUE"] as const;
export const FAILED_ASAAS_STATUSES = [
  "REFUNDED",
  "REFUND_REQUESTED",
  "REFUND_IN_PROGRESS",
  "CHARGEBACK_REQUESTED",
  "CHARGEBACK_DISPUTE",
  "AWAITING_CHARGEBACK_REVERSAL",
  "DUNNING_REQUESTED",
  "DUNNING_RECEIVED",
  "DELETED",
  "CANCELLED",
  "CANCELED",
  "FAILED",
  "REFUSED",
] as const;

const statusesOf = (data: PaymentCheckResult) =>
  [data.status, data.asaas_status].filter((v): v is string => typeof v === "string").map((v) => v.toUpperCase());

export function classifyPaymentCheck(data?: PaymentCheckResult | null): PaymentPhase {
  if (!data) return "pending";
  if (isPaymentConfirmed(data)) return "confirmed";
  const statuses = statusesOf(data);
  if (statuses.some((s) => (FAILED_ASAAS_STATUSES as readonly string[]).includes(s))) return "failed";
  if (statuses.some((s) => (EXPIRED_ASAAS_STATUSES as readonly string[]).includes(s) || s === "EXPIRED")) return "expired";
  return "pending";
}

/** Pedido já pago no banco (orders.payment_status) — mesmos status que contam como venda no painel. */
export function isPaidOrderStatus(status?: string | null): boolean {
  return ["confirmed", "paid", "approved"].includes((status ?? "").toLowerCase());
}
