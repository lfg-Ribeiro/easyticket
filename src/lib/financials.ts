/**
 * Regras financeiras do painel (Total Bruto, Taxas do Site, Líquido do Produtor).
 * A implementação é a mesma usada pela Edge Function get-dashboard-metrics.
 */
export * from "../../supabase/functions/_shared/financials";

import { EMPTY_FINANCIAL_SUMMARY, type FinancialSummary } from "../../supabase/functions/_shared/financials";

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
