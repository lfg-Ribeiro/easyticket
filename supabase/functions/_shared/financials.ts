// Regras financeiras OFICIAIS do painel do organizador/produtor (fonte única).
//
// Usado pela Edge Function get-dashboard-metrics e pelo front (src/lib/financials.ts reexporta),
// para que Admin e Produtor vejam exatamente os mesmos números.
//
//  - Só pedidos pagos/confirmados; cortesias nunca entram (não têm pedido: order_id NULL /
//    is_complimentary = true).
//  - Subtotal do pedido (valor base dos ingressos, sem taxa): order.subtotal; se não houver,
//    total_amount - taxa gravada.
//  - Taxa do site, pedido a pedido: a taxa gravada no pedido (platform_fee, ou service_fee em
//    pedidos antigos); se estiver nula/zerada, max(subtotal * 5%, ingressos * R$ 2,50).
//  - Comprador paga a taxa (padrão): Líquido do Produtor = subtotal; Total Bruto = subtotal + taxa.
//  - Evento com taxa absorvida pelo organizador: o comprador pagou só o subtotal, então
//    Total Bruto = subtotal e a taxa sai do produtor (Líquido = subtotal - taxa).
//
// Arquivo sem dependências do Deno nem do navegador (também roda no Vitest).

export const PAID_ORDER_STATUSES = ["confirmed", "paid", "approved"] as const;
export const PLATFORM_FEE_RATE = 0.05;
export const PLATFORM_FEE_MIN_PER_TICKET = 2.5;

export interface FinancialOrder {
  id?: string | null;
  event_id?: string | null;
  quantity?: number | string | null;
  subtotal?: number | string | null;
  total_amount?: number | string | null;
  platform_fee?: number | string | null;
  service_fee?: number | string | null;
  payment_status?: string | null;
  is_complimentary?: boolean | null;
  /** Do evento do pedido (events.fee_absorbed). */
  fee_absorbed?: boolean | null;
}

export interface FinancialSummary {
  /** Pedidos pagos considerados. */
  orders: number;
  /** Ingressos vendidos (soma de order.quantity). */
  tickets: number;
  /** Valor base dos ingressos (sem taxa). */
  ticketsSubtotal: number;
  /** Taxas do Site (plataforma). */
  platformFees: number;
  /** Total Bruto: tudo o que os compradores pagaram. */
  grossTotal: number;
  /** Líquido do Produtor. */
  producerNet: number;
}

export const EMPTY_FINANCIAL_SUMMARY: FinancialSummary = {
  orders: 0,
  tickets: 0,
  ticketsSubtotal: 0,
  platformFees: 0,
  grossTotal: 0,
  producerNet: 0,
};

const num = (value: unknown): number => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const toCents = (value: number) => Math.round(value * 100);
const fromCents = (cents: number) => cents / 100;

/** Pedido pago e que não é cortesia? */
export function isPaidSaleOrder(order: FinancialOrder): boolean {
  if (order.is_complimentary === true) return false;
  if (order.id === null) return false;
  const status = (order.payment_status ?? "").toLowerCase();
  return (PAID_ORDER_STATUSES as readonly string[]).includes(status);
}

/** Taxa gravada no pedido (platform_fee; service_fee em pedidos antigos) ou null se nula/zerada. */
export function storedOrderFee(order: FinancialOrder): number | null {
  const platform = num(order.platform_fee);
  if (platform > 0) return platform;
  const service = num(order.service_fee);
  return service > 0 ? service : null;
}

/** Ingressos do pedido (nunca negativo). */
export function orderTicketsCount(order: FinancialOrder): number {
  return Math.max(0, Math.floor(num(order.quantity)));
}

/** Valor base dos ingressos do pedido (sem taxa de serviço). */
export function orderSubtotal(order: FinancialOrder): number {
  if (order.subtotal !== null && order.subtotal !== undefined && order.subtotal !== "") {
    return Math.max(0, num(order.subtotal));
  }
  return Math.max(0, num(order.total_amount) - (storedOrderFee(order) ?? 0));
}

/** Regra oficial da taxa: max(subtotal * 5%, ingressos * R$ 2,50), em centavos. */
export function officialPlatformFee(subtotal: number, tickets: number): number {
  if (subtotal <= 0 && tickets <= 0) return 0;
  return fromCents(Math.max(Math.round(subtotal * 100 * PLATFORM_FEE_RATE), toCents(tickets * PLATFORM_FEE_MIN_PER_TICKET)));
}

/** Taxa do site do pedido: a gravada; se nula/zerada (pedidos antigos), a regra oficial. */
export function orderPlatformFee(order: FinancialOrder): number {
  return storedOrderFee(order) ?? officialPlatformFee(orderSubtotal(order), orderTicketsCount(order));
}

/** Números de um pedido pago. */
export function orderFinancials(order: FinancialOrder) {
  const subtotal = orderSubtotal(order);
  const fee = orderPlatformFee(order);
  const absorbed = order.fee_absorbed === true;
  return {
    tickets: orderTicketsCount(order),
    ticketsSubtotal: subtotal,
    platformFees: fee,
    grossTotal: absorbed ? subtotal : subtotal + fee,
    producerNet: absorbed ? Math.max(0, subtotal - fee) : subtotal,
  };
}

/** Soma os pedidos pagos (ignora pendentes, expirados, cancelados e cortesias). */
export function summarizeOrders(orders: FinancialOrder[]): FinancialSummary {
  const cents = { ticketsSubtotal: 0, platformFees: 0, grossTotal: 0, producerNet: 0 };
  let count = 0;
  let tickets = 0;
  for (const order of orders) {
    if (!isPaidSaleOrder(order)) continue;
    const f = orderFinancials(order);
    count += 1;
    tickets += f.tickets;
    cents.ticketsSubtotal += toCents(f.ticketsSubtotal);
    cents.platformFees += toCents(f.platformFees);
    cents.grossTotal += toCents(f.grossTotal);
    cents.producerNet += toCents(f.producerNet);
  }
  return {
    orders: count,
    tickets,
    ticketsSubtotal: fromCents(cents.ticketsSubtotal),
    platformFees: fromCents(cents.platformFees),
    grossTotal: fromCents(cents.grossTotal),
    producerNet: fromCents(cents.producerNet),
  };
}

/** Resumo por evento (chave = event_id). */
export function summarizeOrdersByEvent(orders: FinancialOrder[]): Record<string, FinancialSummary> {
  const groups: Record<string, FinancialOrder[]> = {};
  for (const order of orders) {
    if (!order.event_id) continue;
    (groups[order.event_id] ??= []).push(order);
  }
  const result: Record<string, FinancialSummary> = {};
  for (const [eventId, list] of Object.entries(groups)) result[eventId] = summarizeOrders(list);
  return result;
}

/** Soma resumos (ex.: eventos escolhidos no filtro). */
export function mergeSummaries(summaries: FinancialSummary[]): FinancialSummary {
  const total = { ...EMPTY_FINANCIAL_SUMMARY };
  const cents = { ticketsSubtotal: 0, platformFees: 0, grossTotal: 0, producerNet: 0 };
  for (const s of summaries) {
    total.orders += s.orders;
    total.tickets += s.tickets;
    cents.ticketsSubtotal += toCents(s.ticketsSubtotal);
    cents.platformFees += toCents(s.platformFees);
    cents.grossTotal += toCents(s.grossTotal);
    cents.producerNet += toCents(s.producerNet);
  }
  return {
    ...total,
    ticketsSubtotal: fromCents(cents.ticketsSubtotal),
    platformFees: fromCents(cents.platformFees),
    grossTotal: fromCents(cents.grossTotal),
    producerNet: fromCents(cents.producerNet),
  };
}
