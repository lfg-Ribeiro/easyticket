import { describe, expect, it } from "vitest";
import { comboIncludesLabel, comboKey, comboLabel, toComboOffer, toComboOffers, type RawCombo } from "./combos";
import {
  changeComboQuantity,
  computeCart,
  describeCart,
  groupSectorOffers,
  initialQuantities,
  maxForCombo,
  startingPrice,
  toCheckoutItems,
} from "./sectors";
import {
  comboDraftToRow,
  comboRowToDraft,
  emptyComboDraft,
  sectorOptions,
  validateComboDraft,
  validateComboDrafts,
} from "./comboDrafts";

const autoRaw: RawCombo = {
  id: "c1",
  title: "Combo Esquenta + Festa",
  description: "Dois rolês",
  price: "110.00",
  available_quantity: 8,
  primary_sector_name: "VIP",
  auto_generate_partner_ticket: true,
  is_active: true,
  partner_event: { id: "x", title: "Festa Principal", event_date: "2026-12-20" },
  partner_batch: { name: "Lote 1", sector_name: "Pista", available_quantity: 3 },
};
const extRaw: RawCombo = {
  id: "c2",
  title: "Combo Bar",
  price: 70,
  available_quantity: 5,
  primary_sector_name: null,
  auto_generate_partner_ticket: false,
  partner_instructions: "Apresente o QR no bar parceiro",
  partner_event: null,
  partner_batch: null,
};

describe("vitrine de combos", () => {
  it("combo automático: disponível = menor entre o estoque do combo e o do lote parceiro", () => {
    const c = toComboOffer(autoRaw);
    expect(c).toMatchObject({ key: "combo:c1", price: 110, available: 3, soldOut: false, primarySector: "VIP", autoPartner: true, partnerSector: "Pista", partnerEventTitle: "Festa Principal" });
    expect(comboIncludesLabel(c)).toBe("1 ingresso VIP neste evento + 1 ingresso Pista para Festa Principal (20/12)");
  });

  it("combo externo: estoque do combo, setor Geral e instruções", () => {
    const c = toComboOffer(extRaw);
    expect(c).toMatchObject({ available: 5, primarySector: "Geral", autoPartner: false, partnerInstructions: "Apresente o QR no bar parceiro" });
    expect(c.partnerEventTitle).toBeUndefined();
    expect(comboIncludesLabel(c)).toBe("1 ingresso Geral neste evento");
  });

  it("parceiro esgotado, excluído ou sem lote => combo esgotado", () => {
    expect(toComboOffer({ ...autoRaw, partner_batch: { ...autoRaw.partner_batch, available_quantity: 0 } }).soldOut).toBe(true);
    expect(toComboOffer({ ...autoRaw, partner_event: { ...autoRaw.partner_event, deleted_at: "2026-12-01" } }).soldOut).toBe(true);
    expect(toComboOffer({ ...autoRaw, partner_batch: null }).soldOut).toBe(true);
    expect(toComboOffer({ ...extRaw, available_quantity: 0 }).soldOut).toBe(true);
  });

  it('rótulo não repete "Combo"', () => {
    expect(comboLabel("Combo Bar")).toBe("Combo Bar");
    expect(comboLabel("COMBO VIP")).toBe("COMBO VIP");
    expect(comboLabel("Esquenta + Festa")).toBe("Combo Esquenta + Festa");
    expect(comboLabel("Combinado")).toBe("Combo Combinado");
  });

  it("combos inativos não aparecem", () => {
    expect(toComboOffers([autoRaw, { ...extRaw, is_active: false }]).map((c) => c.id)).toEqual(["c1"]);
    expect(toComboOffers(null)).toEqual([]);
  });
});

describe("carrinho com combos e setores avulsos", () => {
  const offers = groupSectorOffers([
    { id: "p1", name: "Lote 1", price: 50, available_quantity: 100, sector_name: "Pista", is_active: true },
    { id: "v1", name: "Lote 1", price: 150, available_quantity: 20, sector_name: "VIP", sort_order: 1, is_active: true },
  ]);
  const combos = toComboOffers([autoRaw, extRaw]);

  it("2x Pista + 1 combo automático + 1 combo externo: soma, taxa do pedido e itens só com ids", () => {
    const cart = computeCart(offers, { Pista: 2, [comboKey("c1")]: 1, [comboKey("c2")]: 1 }, false, combos);
    expect(cart.lines.map((l) => [l.kind, l.sector, l.comboTitle ?? l.batchName, l.quantity, l.lineTotal])).toEqual([
      ["batch", "Pista", "Lote 1", 2, 100],
      ["combo", "VIP", "Combo Esquenta + Festa", 1, 110],
      ["combo", "Geral", "Combo Bar", 1, 70],
    ]);
    expect(cart.quantity).toBe(4);
    expect(cart.subtotal).toBe(280);
    expect(cart.serviceFee).toBe(14);
    expect(cart.total).toBe(294);
    expect(toCheckoutItems(cart)).toEqual([
      { batch_id: "p1", quantity: 2 },
      { combo_id: "c1", quantity: 1 },
      { combo_id: "c2", quantity: 1 },
    ]);
    expect(describeCart(cart)).toBe("2x Pista · 1x Combo Esquenta + Festa · 1x Combo Bar");
  });

  it("combo sozinho no carrinho", () => {
    const cart = computeCart(offers, { [comboKey("c2")]: 2 }, false, combos);
    expect(cart.subtotal).toBe(140);
    expect(toCheckoutItems(cart)).toEqual([{ combo_id: "c2", quantity: 2 }]);
    expect(describeCart(cart)).toBe("2x Combo Bar");
  });

  it("taxa absorvida também vale para combos", () => {
    expect(computeCart(offers, { [comboKey("c1")]: 1 }, true, combos).total).toBe(110);
  });

  it('"a partir de" considera só os lotes (combos não mexem)', () => {
    expect(startingPrice(offers)).toBe(50);
  });

  it("limites: estoque efetivo do combo (parceiro) e 10 por pedido somando tudo", () => {
    let q = initialQuantities(offers, combos);
    expect(q).toEqual({ Pista: 0, VIP: 0, "combo:c1": 0, "combo:c2": 0 });
    for (let i = 0; i < 5; i++) q = changeComboQuantity(combos, q, "combo:c1", 1);
    expect(q["combo:c1"]).toBe(3); // lote parceiro só tem 3
    q = { ...q, Pista: 6 };
    expect(maxForCombo(combos[1], q)).toBe(1); // 3 + 6 = 9 => só mais 1
    q = changeComboQuantity(combos, q, "combo:c2", 5);
    expect(q["combo:c2"]).toBe(1);
    q = changeComboQuantity(combos, q, "combo:c2", -3);
    expect(q["combo:c2"]).toBe(0);
  });

  it("evento de um setor só com combo: o comprador escolhe (não começa com 1 no Geral)", () => {
    const single = groupSectorOffers([{ id: "g", name: "Lote 1", price: 40, available_quantity: 10 }]);
    expect(initialQuantities(single, combos)).toEqual({ Geral: 0, "combo:c1": 0, "combo:c2": 0 });
    expect(initialQuantities(single)).toEqual({ Geral: 1 });
  });
});

describe("rascunho do combo no painel", () => {
  const valid = { ...emptyComboDraft("VIP"), title: "Combo X", price: "99,90", quantity: "50", partnerInstructions: "Mostre o QR" };

  it("externo exige instruções; automático exige evento e lote parceiros", () => {
    expect(validateComboDraft(valid)).toEqual({});
    expect(validateComboDraft({ ...valid, partnerInstructions: " " }).partnerInstructions).toMatch(/Explique/);
    expect(validateComboDraft({ ...valid, auto: true }).partnerEventId).toBe("Escolha o evento parceiro");
    expect(validateComboDraft({ ...valid, auto: true, partnerEventId: "x" }).partnerBatchId).toMatch(/lote/);
    expect(validateComboDraft({ ...valid, auto: true, partnerEventId: "x", partnerBatchId: "b" })).toEqual({});
  });

  it("título, preço e quantidade", () => {
    const e = validateComboDraft({ ...valid, title: " ", price: "-1", quantity: "1.5" });
    expect(Object.keys(e).sort()).toEqual(["price", "quantity", "title"]);
    expect(validateComboDraft({ ...valid, quantity: "3", sold: 5 }).quantity).toMatch(/Já foram vendidas 5/);
    expect(Object.keys(validateComboDrafts([valid, { ...valid, uid: "b", title: "" }]))).toEqual(["b"]);
  });

  it("vira linha de ticket_combos limpando o que não é do modo escolhido", () => {
    expect(comboDraftToRow(valid, "e1")).toMatchObject({
      event_id: "e1", title: "Combo X", price: 99.9, total_quantity: 50, available_quantity: 50,
      primary_sector_name: "VIP", auto_generate_partner_ticket: false, partner_event_id: null, partner_batch_id: null,
      partner_instructions: "Mostre o QR",
    });
    expect(comboDraftToRow({ ...valid, auto: true, partnerEventId: "x", partnerBatchId: "b", sold: 10 }, "e1")).toMatchObject({
      auto_generate_partner_ticket: true, partner_event_id: "x", partner_batch_id: "b", partner_instructions: null, available_quantity: 40,
    });
  });

  it("linha salva vira rascunho com o que já foi vendido", () => {
    const d = comboRowToDraft({
      id: "c1", title: "T", description: null, price: 10, total_quantity: 30, available_quantity: 18, primary_sector_name: "Pista",
      auto_generate_partner_ticket: true, partner_event_id: "x", partner_batch_id: "b", partner_instructions: null, is_active: true,
    });
    expect(d).toMatchObject({ id: "c1", uid: "c1", quantity: "30", sold: 12, auto: true, primarySector: "Pista" });
    expect(sectorOptions(["Pista", "VIP", "Pista"], "Camarote")).toEqual(["Pista", "VIP", "Camarote"]);
    expect(sectorOptions([])).toEqual(["Geral"]);
  });
});
