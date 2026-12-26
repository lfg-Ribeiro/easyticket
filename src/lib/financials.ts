/**
 * Regras financeiras do front — fonte única.
 *
 * 1. Checkout (taxa do comprador e totais do pedido): `calculatePlatformFee`,
 *    `calculateOrderTotals`, `serviceFeeLabel`. Mesma regra da RPC `reserve_order_items`,
 *    que é quem define o valor cobrado de verdade (o front só mostra).
 * 2. Estimativa de custo do gateway e margem da plataforma (`estimateGatewayFee`,
 *    `estimateOrderMargin`): só para análise/telas internas — NUNCA altera valores cobrados.
 * 3. Painel (Total Bruto, Taxas do Site, Líquido do Produtor): a implementação é a mesma da
 *    Edge Function get-dashboard-metrics (reexportada abaixo).
 */
export * from "../../supabase/functions/_shared/financials";

import {
  EMPTY_FINANCIAL_SUMMARY,
  PLATFORM_FEE_RATE,
  type FinancialSummary,
} from "../../supabase/functions/_shared/financials";

// ---------------------------------------------------------------------------
// 1. Checkout: taxa de serviço e totais do pedido
// ---------------------------------------------------------------------------
// Regra: 5% do subtotal, mínimo de R$ 2,50 POR PEDIDO; zero quando o evento absorve a taxa
// (aí ela sai do repasse do organizador). Tudo em centavos inteiros, com arredondamento
// "meio para cima" — igual ao round(subtotal * 0.05, 2) do Postgres para valores positivos.
// Subtotal 0 => taxa 0 na tela (comportamento de sempre). Atenção: a RPC cobra o mínimo de
// R$ 2,50 mesmo num pedido de R$ 0,00 (lote gratuito) — divergência anterior a este módulo,
// anotada para decisão no Bloco 2 (isentar no servidor ou mostrar a taxa na tela).

export type PaymentMethod = "pix" | "card";

/** Mínimo da taxa de serviço, por pedido (R$). */
export const PLATFORM_FEE_MIN_PER_ORDER = 2.5;
export const PLATFORM_FEE_MIN_PER_ORDER_CENTS = 250;
/** 5% em pontos-base (1 bp = 0,01%), para contas só com inteiros. */
const PLATFORM_FEE_RATE_BPS = Math.round(PLATFORM_FEE_RATE * 10_000);

/** Reais → centavos inteiros (tolerante a 0.1 + 0.2 e afins). */
export const moneyToCents = (value: number) => (Number.isFinite(value) ? Math.round(value * 100) : 0);
export const centsToMoney = (cents: number) => cents / 100;

/** `cents * bps / 10000` arredondado meio para cima, só com inteiros (valores ≥ 0). */
const applyBps = (cents: number, bps: number) => Math.floor((cents * bps + 5_000) / 10_000);

/** Taxa de serviço em centavos: 5% do subtotal, mínimo de 250 centavos por pedido. */
export function calculatePlatformFeeCents(subtotalCents: number): number {
  const cents = Math.round(subtotalCents);
  if (!Number.isFinite(cents) || cents <= 0) return 0;
  return Math.max(applyBps(cents, PLATFORM_FEE_RATE_BPS), PLATFORM_FEE_MIN_PER_ORDER_CENTS);
}

/** Taxa de serviço do pedido (R$): 5% do subtotal, mínimo de R$ 2,50 por pedido. */
export function calculatePlatformFee(subtotal: number): number {
  return centsToMoney(calculatePlatformFeeCents(moneyToCents(subtotal)));
}

/** true quando o mínimo de R$ 2,50 vale mais que os 5% (pedidos abaixo de R$ 49,90). */
export function isMinimumPlatformFee(subtotal: number): boolean {
  const cents = moneyToCents(subtotal);
  return cents > 0 && applyBps(cents, PLATFORM_FEE_RATE_BPS) < PLATFORM_FEE_MIN_PER_ORDER_CENTS;
}

export interface OrderTotalsInput {
  /** Soma dos ingressos/combos, sem taxa (R$). */
  subtotal: number;
  /** Evento com taxa absorvida pelo organizador (events.fee_absorbed). */
  feeAbsorbed?: boolean;
  /** Não muda os totais (a taxa é a mesma no Pix e no cartão) — entra nas estimativas de custo. */
  paymentMethod?: PaymentMethod;
}

export interface OrderTotals {
  subtotal: number;
  /** Taxa de serviço da plataforma (5%, mín. R$ 2,50) — paga pelo comprador ou absorvida. */
  platformFee: number;
  /** Parte da taxa somada ao total do comprador (0 quando o organizador absorve). */
  buyerFee: number;
  /** O que o comprador paga. */
  buyerTotal: number;
  /** Repasse do organizador (subtotal; menos a taxa quando ele a absorve). */
  organizerReceives: number;
  paymentMethod: PaymentMethod;
}

/** Totais de um pedido: o mesmo valor que a RPC grava (total_amount = subtotal + taxa do comprador). */
export function calculateOrderTotals({ subtotal, feeAbsorbed = false, paymentMethod = "pix" }: OrderTotalsInput): OrderTotals {
  const subtotalCents = Math.max(0, moneyToCents(subtotal));
  const feeCents = calculatePlatformFeeCents(subtotalCents);
  const buyerFeeCents = feeAbsorbed ? 0 : feeCents;
  return {
    subtotal: centsToMoney(subtotalCents),
    platformFee: centsToMoney(feeCents),
    buyerFee: centsToMoney(buyerFeeCents),
    buyerTotal: centsToMoney(subtotalCents + buyerFeeCents),
    organizerReceives: centsToMoney(Math.max(0, subtotalCents - (feeAbsorbed ? feeCents : 0))),
    paymentMethod,
  };
}

/** Rótulo da taxa no resumo do checkout: "(5%)" só quando é mesmo 5% — abaixo de R$ 49,90 vale o mínimo. */
export function serviceFeeLabel({ subtotal, feeAbsorbed = false }: { subtotal: number; feeAbsorbed?: boolean }): string {
  if (feeAbsorbed) return "Taxa de serviço";
  return isMinimumPlatformFee(subtotal) ? "Taxa de serviço (mínima)" : "Taxa de serviço (5%)";
}

// ---------------------------------------------------------------------------
// 2. Estimativas de custo do gateway e margem da plataforma
// ---------------------------------------------------------------------------
// Tabelas públicas conferidas em dez/2026 — o contrato de cada conta pode ter outras taxas.
// Servem para simular margem (ex.: Asaas x Mercado Pago no Bloco 2) e NÃO entram em nenhum
// valor cobrado do comprador nem no repasse do organizador.

export interface GatewayFeeRule {
  /** Parte fixa por transação recebida (R$). */
  fixed: number;
  /** Parte percentual (ex.: 2.99 = 2,99%). */
  percent: number;
}

export interface GatewayRates {
  id: "asaas" | "mercadopago";
  label: string;
  /** Mês em que a tabela pública foi conferida. */
  checkedAt: string;
  source: string;
  pix: GatewayFeeRule;
  /** Cartão de crédito por faixa de parcelas (1 = à vista), em ordem crescente. */
  card: ReadonlyArray<{ maxInstallments: number; rule: GatewayFeeRule }>;
}

/** Asaas, tabela padrão (https://www.asaas.com/precos-e-taxas). */
export const ASAAS_RATES: GatewayRates = {
  id: "asaas",
  label: "Asaas (tabela padrão)",
  checkedAt: "2026-12",
  source: "https://www.asaas.com/precos-e-taxas",
  pix: { fixed: 1.99, percent: 0 },
  card: [
    { maxInstallments: 1, rule: { fixed: 0.49, percent: 2.99 } },
    { maxInstallments: 6, rule: { fixed: 0.49, percent: 3.49 } },
    { maxInstallments: 12, rule: { fixed: 0.49, percent: 3.99 } },
    { maxInstallments: 21, rule: { fixed: 0.49, percent: 4.29 } },
  ],
};

/** Asaas, promoção dos 3 primeiros meses de conta nova. */
export const ASAAS_PROMO_RATES: GatewayRates = {
  ...ASAAS_RATES,
  label: "Asaas (promoção dos 3 primeiros meses)",
  pix: { fixed: 0.99, percent: 0 },
  card: [
    { maxInstallments: 1, rule: { fixed: 0.49, percent: 1.99 } },
    { maxInstallments: 6, rule: { fixed: 0.49, percent: 2.49 } },
    { maxInstallments: 12, rule: { fixed: 0.49, percent: 2.99 } },
    { maxInstallments: 21, rule: { fixed: 0.49, percent: 3.29 } },
  ],
};

/**
 * Mercado Pago — PRÉVIA para o Bloco 2 (Checkout Transparente, recebimento na hora;
 * https://www.mercadopago.com.br/landing/checkout). Parcelado não modelado: usa a taxa à vista.
 */
export const MERCADO_PAGO_PREVIEW_RATES: GatewayRates = {
  id: "mercadopago",
  label: "Mercado Pago (prévia, recebimento na hora)",
  checkedAt: "2026-12",
  source: "https://www.mercadopago.com.br/landing/checkout",
  pix: { fixed: 0, percent: 0.99 },
  card: [{ maxInstallments: 1, rule: { fixed: 0, percent: 4.98 } }],
};

export interface GatewayEstimateOptions {
  rates?: GatewayRates;
  /** Parcelas no cartão (1 = à vista; o checkout de hoje só faz à vista). */
  installments?: number;
}

function gatewayRule(paymentMethod: PaymentMethod, { rates = ASAAS_RATES, installments = 1 }: GatewayEstimateOptions): GatewayFeeRule {
  if (paymentMethod === "pix") return rates.pix;
  const n = Math.max(1, Math.floor(installments));
  return (rates.card.find((tier) => n <= tier.maxInstallments) ?? rates.card[rates.card.length - 1]).rule;
}

/** Custo estimado do gateway sobre o valor cobrado (nunca maior que o próprio valor). */
export function estimateGatewayFee(amount: number, paymentMethod: PaymentMethod, options: GatewayEstimateOptions = {}): number {
  const amountCents = Math.max(0, moneyToCents(amount));
  if (amountCents === 0) return 0;
  const rule = gatewayRule(paymentMethod, options);
  const feeCents = moneyToCents(rule.fixed) + applyBps(amountCents, Math.round(rule.percent * 100));
  return centsToMoney(Math.min(feeCents, amountCents));
}

export interface OrderMarginEstimate extends OrderTotals {
  /** Custo estimado do gateway sobre o total cobrado do comprador. */
  gatewayFee: number;
  /** Taxa de serviço − custo do gateway (negativo = a plataforma paga para vender). */
  platformMargin: number;
}

/** Totais do pedido + custo estimado do gateway + margem da plataforma. Só estimativa. */
export function estimateOrderMargin(input: OrderTotalsInput, options: GatewayEstimateOptions = {}): OrderMarginEstimate {
  const totals = calculateOrderTotals(input);
  const gatewayFee = estimateGatewayFee(totals.buyerTotal, totals.paymentMethod, options);
  return {
    ...totals,
    gatewayFee,
    platformMargin: centsToMoney(moneyToCents(totals.platformFee) - moneyToCents(gatewayFee)),
  };
}

// ---------------------------------------------------------------------------
// 3. Painel (resposta da Edge Function get-dashboard-metrics)
// ---------------------------------------------------------------------------

/** Resumo de um evento/escopo como a Edge Function devolve (snake_case). */
export interface MetricsPayload {
  orders?: number;
  tickets?: number;
  tickets_subtotal?: number;
  platform_fees?: number;
  total_bruto?: number;
  producer_net?: number;
  checkins?: number;
}

export interface DashboardMetricsResponse extends MetricsPayload {
  per_event?: Record<string, MetricsPayload>;
  total_tickets?: number;
  total_checkins?: number;
  total_events?: number;
  // formato antigo da função (antes do redeploy)
  total_revenue?: number;
  total_fees?: number;
}

export interface ScopedSummary extends FinancialSummary {
  checkins: number;
}

const n = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** Converte a resposta da função no resumo usado pelos cartões. */
export function fromMetricsPayload(p: MetricsPayload | undefined): ScopedSummary {
  if (!p) return { ...EMPTY_FINANCIAL_SUMMARY, checkins: 0 };
  return {
    orders: n(p.orders),
    tickets: n(p.tickets),
    ticketsSubtotal: n(p.tickets_subtotal),
    platformFees: n(p.platform_fees),
    grossTotal: n(p.total_bruto),
    producerNet: n(p.producer_net),
    checkins: n(p.checkins),
  };
}

/**
 * Totais gerais da resposta. Se a função ainda estiver na versão antiga (sem total_bruto),
 * usa os campos antigos: total_revenue = subtotal dos ingressos e total_fees = taxas.
 */
export function totalsFromResponse(r: DashboardMetricsResponse): ScopedSummary {
  if (typeof r.total_bruto === "number") {
    return { ...fromMetricsPayload(r), tickets: n(r.tickets ?? r.total_tickets), checkins: n(r.checkins ?? r.total_checkins) };
  }
  const subtotal = n(r.total_revenue);
  const fees = n(r.total_fees);
  return {
    orders: 0,
    tickets: n(r.total_tickets),
    ticketsSubtotal: subtotal,
    platformFees: fees,
    grossTotal: Math.round((subtotal + fees) * 100) / 100,
    producerNet: subtotal,
    checkins: n(r.total_checkins),
  };
}
