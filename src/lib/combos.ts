/**
 * Combos promocionais cruzados (Evento 1 + Evento X).
 *
 * Um combo é vendido na página do Evento 1, com preço e estoque próprios:
 * - com ingresso automático: cada unidade gera 2 ingressos (Evento 1 no setor do combo +
 *   Evento X no lote/setor parceiro), e o estoque do lote parceiro é baixado junto;
 * - sem ingresso automático: cada unidade gera 1 ingresso do Evento 1 com as instruções de
 *   uso no parceiro.
 *
 * O preço cobrado é sempre calculado no servidor (RPC `reserve_order_items`).
 */
import { normalizeSectorName } from "@/lib/sectors";

/** Chave do combo no carrinho (nomes de setor têm no máximo 40 caracteres: nunca colidem). */
export const COMBO_KEY_PREFIX = "combo:";
export const comboKey = (id: string) => `${COMBO_KEY_PREFIX}${id}`;
export const isComboKey = (key: string) => key.startsWith(COMBO_KEY_PREFIX);

/** Combo como vem do Supabase (tabela ticket_combos + evento/lote parceiros). */
export interface RawCombo {
  id: string;
  title: string;
  description?: string | null;
  price: number | string;
  available_quantity: number;
  total_quantity?: number;
  primary_sector_name?: string | null;
  auto_generate_partner_ticket?: boolean | null;
  partner_instructions?: string | null;
  is_active?: boolean | null;
  partner_event?: { id?: string; title?: string | null; event_date?: string | null; deleted_at?: string | null } | null;
  partner_batch?: { name?: string | null; sector_name?: string | null; available_quantity?: number | null } | null;
}

/** O que a vitrine/checkout mostra de cada combo. */
export interface ComboOffer {
  id: string;
  key: string;
  title: string;
  description?: string;
  price: number;
  /** Unidades que ainda dá para vender (combo e, se automático, lote parceiro). */
  available: number;
  soldOut: boolean;
  /** Setor do ingresso no evento atual. */
  primarySector: string;
  autoPartner: boolean;
  partnerEventTitle?: string;
  partnerEventDate?: string;
  partnerSector?: string;
  partnerBatchName?: string;
  partnerInstructions?: string;
}

export function toComboOffer(raw: RawCombo): ComboOffer {
  const autoPartner = !!raw.auto_generate_partner_ticket;
  const partnerGone = autoPartner && (!raw.partner_event || !!raw.partner_event.deleted_at || !raw.partner_batch);
  const partnerStock = autoPartner ? Math.max(0, raw.partner_batch?.available_quantity ?? 0) : Infinity;
  const available = partnerGone ? 0 : Math.max(0, Math.min(raw.available_quantity ?? 0, partnerStock));
  return {
    id: raw.id,
    key: comboKey(raw.id),
    title: raw.title,
    description: raw.description || undefined,
    price: Number(raw.price) || 0,
    available,
    soldOut: available <= 0,
    primarySector: normalizeSectorName(raw.primary_sector_name),
    autoPartner,
    partnerEventTitle: autoPartner ? raw.partner_event?.title || undefined : undefined,
    partnerEventDate: autoPartner ? raw.partner_event?.event_date || undefined : undefined,
    partnerSector: autoPartner && raw.partner_batch ? normalizeSectorName(raw.partner_batch.sector_name) : undefined,
    partnerBatchName: autoPartner ? raw.partner_batch?.name || undefined : undefined,
    partnerInstructions: !autoPartner ? raw.partner_instructions || undefined : undefined,
  };
}

/** Combos ativos para a vitrine, na ordem recebida (inativos nunca aparecem). */
export function toComboOffers(raws: RawCombo[] | null | undefined): ComboOffer[] {
  return (raws ?? []).filter((c) => c.is_active !== false).map(toComboOffer);
}

const formatShortDate = (iso?: string) => {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}` : "";
};

/** "1 ingresso VIP neste evento + 1 ingresso Pista para Festa Principal (20/12)". */
export function comboIncludesLabel(combo: ComboOffer): string {
  const here = `1 ingresso ${combo.primarySector} neste evento`;
  if (!combo.autoPartner) return here;
  const date = formatShortDate(combo.partnerEventDate);
  const partner = `1 ingresso ${combo.partnerSector ?? "Geral"} para ${combo.partnerEventTitle ?? "o evento parceiro"}${date ? ` (${date})` : ""}`;
  return `${here} + ${partner}`;
}

/** "Combo Bar" para títulos que já dizem "Combo…"; senão prefixa ("Combo Esquenta + Festa"). */
export function comboLabel(title: string | null | undefined): string {
  const clean = (title ?? "").trim();
  return /^combo\b/i.test(clean) ? clean : `Combo ${clean}`.trim();
}

/** Combos de um evento montado sem `combos` (telas/testes antigos): nenhum. */
export function combosFromEvent(event: { combos?: ComboOffer[] }): ComboOffer[] {
  return event.combos ?? [];
}
