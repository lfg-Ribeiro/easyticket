/**
 * Combos promocionais no painel do organizador (Criar/Editar evento): rascunho do formulário,
 * validação e conversão para a tabela `ticket_combos`.
 *
 * O banco revalida tudo (CHECK + gatilho `validate_ticket_combo`): evento/lote parceiro
 * obrigatórios no modo automático, lote do próprio evento parceiro e evento parceiro que o
 * organizador também organiza.
 */
import { DEFAULT_SECTOR, normalizeSectorName } from "@/lib/sectors";

export const COMBO_TITLE_MAX = 120;

export interface ComboDraft {
  /** Chave estável na tela (ids de combos novos ainda não existem). */
  uid: string;
  /** id em ticket_combos (combos já salvos). */
  id?: string;
  title: string;
  description: string;
  price: string;
  quantity: string;
  primarySector: string;
  /** Interruptor "Gerar ingresso automático para o Evento X?" */
  auto: boolean;
  partnerEventId: string;
  partnerBatchId: string;
  partnerInstructions: string;
  isActive: boolean;
  /** Unidades já vendidas (combos salvos); combo vendido não pode ser apagado, só desativado. */
  sold: number;
}

export type ComboField = "title" | "price" | "quantity" | "partnerEventId" | "partnerBatchId" | "partnerInstructions";
export type ComboErrors = Partial<Record<ComboField, string>>;

let uidCounter = 0;
export const newComboUid = () => `combo-${Date.now().toString(36)}-${++uidCounter}`;

export function emptyComboDraft(primarySector: string = DEFAULT_SECTOR): ComboDraft {
  return {
    uid: newComboUid(),
    title: "",
    description: "",
    price: "",
    quantity: "",
    primarySector: normalizeSectorName(primarySector),
    auto: false,
    partnerEventId: "",
    partnerBatchId: "",
    partnerInstructions: "",
    isActive: true,
    sold: 0,
  };
}

export interface ComboRow {
  id: string;
  title: string;
  description: string | null;
  price: number | string;
  total_quantity: number;
  available_quantity: number;
  primary_sector_name: string | null;
  auto_generate_partner_ticket: boolean;
  partner_event_id: string | null;
  partner_batch_id: string | null;
  partner_instructions: string | null;
  is_active: boolean;
}

/** Linha do banco => rascunho do formulário de edição. */
export function comboRowToDraft(row: ComboRow): ComboDraft {
  return {
    uid: row.id,
    id: row.id,
    title: row.title,
    description: row.description ?? "",
    price: String(row.price),
    quantity: String(row.total_quantity),
    primarySector: normalizeSectorName(row.primary_sector_name),
    auto: !!row.auto_generate_partner_ticket,
    partnerEventId: row.partner_event_id ?? "",
    partnerBatchId: row.partner_batch_id ?? "",
    partnerInstructions: row.partner_instructions ?? "",
    isActive: row.is_active,
    sold: Math.max(0, row.total_quantity - row.available_quantity),
  };
}

/** Valida um combo; retorna só os campos com erro. */
export function validateComboDraft(d: ComboDraft): ComboErrors {
  const errors: ComboErrors = {};
  const title = d.title.trim();
  if (!title) errors.title = "Informe o título do combo";
  else if (title.length > COMBO_TITLE_MAX) errors.title = `Use no máximo ${COMBO_TITLE_MAX} caracteres`;

  const price = Number(d.price.replace(",", "."));
  if (d.price.trim() === "") errors.price = "Informe o preço promocional";
  else if (!Number.isFinite(price) || price < 0) errors.price = "O preço não pode ser negativo";

  const qty = Number(d.quantity);
  if (d.quantity.trim() === "") errors.quantity = "Informe a quantidade disponível";
  else if (!Number.isInteger(qty) || qty < 1) errors.quantity = "A quantidade deve ser um número inteiro maior que zero";
  else if (qty < d.sold) errors.quantity = `Já foram vendidas ${d.sold} unidades deste combo; a quantidade não pode ser menor`;

  if (d.auto) {
    if (!d.partnerEventId) errors.partnerEventId = "Escolha o evento parceiro";
    else if (!d.partnerBatchId) errors.partnerBatchId = "Escolha o lote/setor do evento parceiro";
  } else if (d.partnerInstructions.trim().length < 3) {
    errors.partnerInstructions = "Explique como usar o combo no parceiro (ex.: apresente este QR Code na portaria)";
  }
  return errors;
}

/** Erros de todos os combos, por uid (vazio = tudo certo). */
export function validateComboDrafts(drafts: ComboDraft[]): Record<string, ComboErrors> {
  const all: Record<string, ComboErrors> = {};
  for (const d of drafts) {
    const e = validateComboDraft(d);
    if (Object.keys(e).length) all[d.uid] = e;
  }
  return all;
}

/**
 * Rascunho => colunas de ticket_combos. Em combos já salvos o estoque disponível é
 * recalculado a partir do que já foi vendido (total novo - vendidos).
 */
export function comboDraftToRow(d: ComboDraft, eventId: string) {
  const total = Number(d.quantity);
  return {
    event_id: eventId,
    title: d.title.trim(),
    description: d.description.trim() || null,
    price: Number(d.price.replace(",", ".")),
    total_quantity: total,
    available_quantity: Math.max(0, total - d.sold),
    primary_sector_name: normalizeSectorName(d.primarySector),
    auto_generate_partner_ticket: d.auto,
    partner_event_id: d.auto ? d.partnerEventId : null,
    partner_batch_id: d.auto ? d.partnerBatchId : null,
    partner_instructions: d.auto ? null : d.partnerInstructions.trim() || null,
    is_active: d.isActive,
  };
}

/** Setores oferecidos no seletor "Setor no evento atual" (sem repetição, "Geral" se não houver). */
export function sectorOptions(sectors: (string | null | undefined)[], current?: string): string[] {
  const list: string[] = [];
  for (const s of [...sectors, current]) {
    if (s === undefined) continue;
    const name = normalizeSectorName(s);
    if (!list.includes(name)) list.push(name);
  }
  return list.length ? list : [DEFAULT_SECTOR];
}
