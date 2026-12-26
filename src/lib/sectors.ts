/**
 * Setores / tipos de ingresso (Pista, VIP, Camarote, Backstage…).
 *
 * Cada setor tem a sua própria sequência de lotes (Lote 1, Lote 2…) e o seu próprio
 * "lote à venda" — os setores são vendidos ao mesmo tempo. Eventos antigos têm só o
 * setor padrão "Geral", que se comporta exatamente como antes.
 *
 * Valores de dinheiro do carrinho são calculados em centavos (inteiros) para não acumular
 * erro de ponto flutuante. A regra é a mesma da RPC `reserve_order_items`, que é quem
 * define o valor cobrado de verdade (o front só mostra).
 */

import { comboLabel, type ComboOffer } from "@/lib/combos";
import { PLATFORM_FEE_MIN_PER_ORDER_CENTS, PLATFORM_FEE_RATE, calculatePlatformFeeCents } from "@/lib/financials";

export const DEFAULT_SECTOR = "Geral";
export const SECTOR_SUGGESTIONS = ["Pista", "VIP", "Camarote", "Backstage"] as const;
export const SECTOR_NAME_MAX = 40;
export const MAX_TICKETS_PER_ORDER = 10;

/** Taxa de serviço por pedido: 5% do subtotal, mínimo de R$ 2,50 (salvo taxa absorvida). Regra em src/lib/financials.ts. */
export const SERVICE_FEE_RATE = PLATFORM_FEE_RATE;
export const SERVICE_FEE_MIN_CENTS = PLATFORM_FEE_MIN_PER_ORDER_CENTS;

/** Mesma normalização do banco (`normalize_sector_name`): apara, junta espaços, máx. 40, vazio => Geral. */
export function normalizeSectorName(value: string | null | undefined): string {
  const clean = (value ?? "").replace(/\s+/g, " ").trim().slice(0, SECTOR_NAME_MAX).trim();
  return clean || DEFAULT_SECTOR;
}

export function isDefaultSector(sector: string | null | undefined): boolean {
  return normalizeSectorName(sector) === DEFAULT_SECTOR;
}

/** Lote como vem do Supabase (colunas usadas pela vitrine). */
export interface RawBatch {
  id?: string;
  name: string;
  price: number | string;
  available_quantity: number;
  is_active?: boolean | null;
  sort_order?: number | null;
  status?: string | null;
  sector_name?: string | null;
}

/** O que a vitrine mostra de cada setor: o lote à venda agora (ou "esgotado"). */
export interface SectorOffer {
  sector: string;
  /** Lote à venda do setor; ausente quando o setor está esgotado. */
  batchId?: string;
  batchName?: string;
  /** Preço unitário do lote à venda (0 quando esgotado). */
  price: number;
  /** Ingressos restantes no lote à venda. */
  available: number;
  soldOut: boolean;
}

const bySortOrder = (a: RawBatch, b: RawBatch) => (a.sort_order ?? 0) - (b.sort_order ?? 0);

/**
 * Lote à venda dentro de um conjunto de lotes (um setor): o marcado como ativo que ainda
 * tem estoque; senão, o primeiro com estoque pela ordem. Mesma regra de
 * `current_sector_batch_id` no banco.
 */
export function pickCurrentBatch<T extends RawBatch>(batches: T[]): T | undefined {
  const withStock = batches.filter((b) => (b.available_quantity ?? 0) > 0);
  return withStock.find((b) => b.is_active) ?? [...withStock].sort(bySortOrder)[0];
}

/** Agrupa os lotes por setor, na ordem em que os setores aparecem (sort_order). */
export function groupBatchesBySector<T extends RawBatch>(batches: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const batch of [...batches].sort(bySortOrder)) {
    const sector = normalizeSectorName(batch.sector_name);
    const list = groups.get(sector) ?? [];
    list.push(batch);
    groups.set(sector, list);
  }
  return groups;
}

/** Um card por setor, cada um com o seu lote à venda (simultâneos). */
export function groupSectorOffers(batches: RawBatch[]): SectorOffer[] {
  const offers: SectorOffer[] = [];
  for (const [sector, list] of groupBatchesBySector(batches)) {
    const current = pickCurrentBatch(list);
    offers.push(
      current
        ? {
            sector,
            batchId: current.id,
            batchName: current.name,
            price: Number(current.price) || 0,
            available: current.available_quantity,
            soldOut: false,
          }
        : { sector, price: 0, available: 0, soldOut: true },
    );
  }
  return offers;
}

/** "A partir de": menor preço entre os lotes à venda de qualquer setor (null se tudo esgotado). */
export function startingPrice(offers: SectorOffer[]): number | null {
  const prices = offers.filter((o) => !o.soldOut).map((o) => o.price);
  return prices.length ? Math.min(...prices) : null;
}

/** Atalho para listagens: lotes crus => "a partir de". */
export function startingPriceFromBatches(batches: RawBatch[]): number | null {
  return startingPrice(groupSectorOffers(batches));
}

/** Só o setor "Geral": a vitrine e o checkout ficam exatamente como antes dos setores. */
export function isSingleGeneralSector(offers: SectorOffer[]): boolean {
  return offers.length <= 1 && (offers.length === 0 || isDefaultSector(offers[0].sector));
}

/** Nome do setor para selos (Meus Ingressos, QR, portaria): some no setor padrão. */
export function sectorBadgeLabel(sector: string | null | undefined): string | null {
  return isDefaultSector(sector) ? null : normalizeSectorName(sector);
}

export const toCents = (value: number) => Math.round(value * 100);
export const fromCents = (cents: number) => cents / 100;

/** Taxa somada ao total do comprador, em centavos (0 quando o organizador absorve a taxa). */
export function serviceFeeCents(subtotalCents: number, feeAbsorbed = false): number {
  return feeAbsorbed ? 0 : calculatePlatformFeeCents(subtotalCents);
}

/** Quantidade escolhida por setor (chave = nome do setor) e por combo (chave = "combo:<id>"). */
export type SectorQuantities = Record<string, number>;

export interface CartLine {
  /** "batch" = setor/lote avulso; "combo" = combo promocional. */
  kind: "batch" | "combo";
  /** Setor do ingresso no evento (no combo, o setor concedido pelo combo). */
  sector: string;
  batchId?: string;
  batchName?: string;
  comboId?: string;
  comboTitle?: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface CartSummary {
  lines: CartLine[];
  quantity: number;
  subtotal: number;
  serviceFee: number;
  total: number;
}

/** Soma o carrinho (ex.: 2x Pista + 1x VIP + 1x Combo) com a taxa de serviço do pedido. */
export function computeCart(
  offers: SectorOffer[],
  quantities: SectorQuantities,
  feeAbsorbed = false,
  combos: ComboOffer[] = [],
): CartSummary {
  const lines: CartLine[] = [];
  let subtotalCents = 0;
  let quantity = 0;
  for (const offer of offers) {
    const qty = Math.max(0, Math.floor(quantities[offer.sector] ?? 0));
    if (!qty || offer.soldOut) continue;
    const lineCents = toCents(offer.price) * qty;
    subtotalCents += lineCents;
    quantity += qty;
    lines.push({
      kind: "batch",
      sector: offer.sector,
      batchId: offer.batchId,
      batchName: offer.batchName,
      unitPrice: offer.price,
      quantity: qty,
      lineTotal: fromCents(lineCents),
    });
  }
  for (const combo of combos) {
    const qty = Math.max(0, Math.floor(quantities[combo.key] ?? 0));
    if (!qty || combo.soldOut) continue;
    const lineCents = toCents(combo.price) * qty;
    subtotalCents += lineCents;
    quantity += qty;
    lines.push({
      kind: "combo",
      sector: combo.primarySector,
      comboId: combo.id,
      comboTitle: combo.title,
      unitPrice: combo.price,
      quantity: qty,
      lineTotal: fromCents(lineCents),
    });
  }
  const feeCents = serviceFeeCents(subtotalCents, feeAbsorbed);
  return {
    lines,
    quantity,
    subtotal: fromCents(subtotalCents),
    serviceFee: fromCents(feeCents),
    total: fromCents(subtotalCents + feeCents),
  };
}

const othersTotal = (quantities: SectorQuantities, key: string) =>
  Object.entries(quantities).reduce((sum, [k, qty]) => (k === key ? sum : sum + qty), 0);

/** Quanto ainda dá para adicionar num setor (estoque do lote e limite por pedido, somando combos). */
export function maxForSector(offer: SectorOffer, quantities: SectorQuantities, maxPerOrder = MAX_TICKETS_PER_ORDER): number {
  if (offer.soldOut) return 0;
  return Math.max(0, Math.min(offer.available, maxPerOrder - othersTotal(quantities, offer.sector)));
}

/** Quanto ainda dá para adicionar de um combo (estoque do combo/parceiro e limite por pedido). */
export function maxForCombo(combo: ComboOffer, quantities: SectorQuantities, maxPerOrder = MAX_TICKETS_PER_ORDER): number {
  if (combo.soldOut) return 0;
  return Math.max(0, Math.min(combo.available, maxPerOrder - othersTotal(quantities, combo.key)));
}

/** Aplica +1/-1 num setor respeitando estoque e limite por pedido. */
export function changeSectorQuantity(
  offers: SectorOffer[],
  quantities: SectorQuantities,
  sector: string,
  delta: number,
  { min = 0, maxPerOrder = MAX_TICKETS_PER_ORDER }: { min?: number; maxPerOrder?: number } = {},
): SectorQuantities {
  const offer = offers.find((o) => o.sector === sector);
  if (!offer) return quantities;
  const next = (quantities[sector] ?? 0) + delta;
  const clamped = Math.max(min, Math.min(maxForSector(offer, quantities, maxPerOrder), next));
  return { ...quantities, [sector]: clamped };
}

/** Aplica +1/-1 num combo respeitando estoque e limite por pedido. */
export function changeComboQuantity(
  combos: ComboOffer[],
  quantities: SectorQuantities,
  key: string,
  delta: number,
  { maxPerOrder = MAX_TICKETS_PER_ORDER }: { maxPerOrder?: number } = {},
): SectorQuantities {
  const combo = combos.find((c) => c.key === key);
  if (!combo) return quantities;
  const next = (quantities[key] ?? 0) + delta;
  return { ...quantities, [key]: Math.max(0, Math.min(maxForCombo(combo, quantities, maxPerOrder), next)) };
}

/**
 * Quantidades iniciais: com um único setor (e sem combos) já começa com 1, como antes;
 * com vários setores ou combos, o comprador escolhe.
 */
export function initialQuantities(offers: SectorOffer[], combos: ComboOffer[] = []): SectorQuantities {
  const available = offers.filter((o) => !o.soldOut);
  if (combos.length === 0 && offers.length === 1 && available.length === 1) return { [available[0].sector]: 1 };
  return Object.fromEntries([...offers.map((o) => [o.sector, 0]), ...combos.map((c) => [c.key, 0])]);
}

export type CheckoutItem = { batch_id: string; quantity: number } | { combo_id: string; quantity: number };

/** Corpo do create-checkout: só lote/combo e quantidade (o preço é sempre calculado no servidor). */
export function toCheckoutItems(cart: CartSummary): CheckoutItem[] {
  return cart.lines.flatMap((l): CheckoutItem[] => {
    if (l.kind === "combo" && l.comboId) return [{ combo_id: l.comboId, quantity: l.quantity }];
    if (l.kind === "batch" && l.batchId) return [{ batch_id: l.batchId, quantity: l.quantity }];
    return [];
  });
}

/** Resumo curto do carrinho (ex.: "2x Pista · 1x Combo Esquenta"); vazio quando é só o setor padrão. */
export function describeCart(cart: CartSummary): string {
  if (cart.lines.every((l) => l.kind === "batch" && isDefaultSector(l.sector))) return "";
  return cart.lines.map((l) => (l.kind === "combo" ? `${l.quantity}x ${comboLabel(l.comboTitle)}` : `${l.quantity}x ${l.sector}`)).join(" · ");
}

/** Campos do evento usados para montar a vitrine (evita dependência circular com @/types/event). */
interface EventLike {
  sectors?: SectorOffer[];
  activeBatchId?: string;
  activeBatchName?: string;
  price: number;
  availableTickets: number;
}

/**
 * Setores do evento. Eventos montados sem `sectors` (telas/testes antigos) viram um único
 * setor "Geral" com o lote ativo — o mesmo comportamento de antes dos setores.
 */
export function offersFromEvent(event: EventLike): SectorOffer[] {
  if (event.sectors && event.sectors.length > 0) return event.sectors;
  const soldOut = !(event.availableTickets > 0);
  return [
    {
      sector: DEFAULT_SECTOR,
      batchId: event.activeBatchId,
      batchName: event.activeBatchName,
      price: soldOut ? 0 : event.price,
      available: Math.max(0, event.availableTickets || 0),
      soldOut,
    },
  ];
}

/** Linhas de um formulário agrupadas por setor, na ordem em que cada setor aparece (com o índice original). */
export function groupRowsBySector<T>(rows: T[], getSector: (row: T) => string | null | undefined) {
  const groups: { sector: string; items: { row: T; index: number }[] }[] = [];
  rows.forEach((row, index) => {
    const sector = normalizeSectorName(getSector(row));
    let group = groups.find((g) => g.sector === sector);
    if (!group) {
      group = { sector, items: [] };
      groups.push(group);
    }
    group.items.push({ row, index });
  });
  return groups;
}

/** Ordena as linhas para salvar: setores juntos (sequência de lotes contínua por setor). */
export function orderRowsBySector<T>(rows: T[], getSector: (row: T) => string | null | undefined): T[] {
  return groupRowsBySector(rows, getSector).flatMap((g) => g.items.map((i) => i.row));
}

/** Próximo nome de lote dentro de um setor ("Lote 3" se o setor já tem 2 lotes). */
export function nextBatchName<T>(rows: T[], getSector: (row: T) => string | null | undefined, sector: string): string {
  const target = normalizeSectorName(sector);
  const count = rows.filter((r) => normalizeSectorName(getSector(r)) === target).length;
  return `Lote ${count + 1}`;
}

/** Nome sugerido para um setor novo: a primeira sugestão ainda não usada (Pista, VIP…). */
export function nextSectorSuggestion(used: string[]): string {
  const taken = new Set(used.map((u) => normalizeSectorName(u).toLowerCase()));
  const free = SECTOR_SUGGESTIONS.find((s) => !taken.has(s.toLowerCase()));
  if (free) return free;
  let n = taken.size + 1;
  while (taken.has(`setor ${n}`)) n++;
  return `Setor ${n}`;
}

/**
 * Garante no máximo um lote ativo por setor (o primeiro marcado). Usado ao salvar,
 * por exemplo quando um lote ativo foi movido para um setor que já tinha outro ativo.
 */
export function keepOneActivePerSector<T extends { is_active: boolean }>(
  rows: T[],
  getSector: (row: T) => string | null | undefined,
): T[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    if (!row.is_active) return row;
    const sector = normalizeSectorName(getSector(row));
    if (seen.has(sector)) return { ...row, is_active: false };
    seen.add(sector);
    return row;
  });
}
