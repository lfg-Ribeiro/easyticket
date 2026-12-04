import { describe, expect, it } from "vitest";
import {
  DEFAULT_SECTOR,
  changeSectorQuantity,
  computeCart,
  describeCart,
  groupRowsBySector,
  groupSectorOffers,
  initialQuantities,
  isSingleGeneralSector,
  keepOneActivePerSector,
  maxForSector,
  nextBatchName,
  nextSectorSuggestion,
  normalizeSectorName,
  offersFromEvent,
  orderRowsBySector,
  pickCurrentBatch,
  sectorBadgeLabel,
  serviceFeeCents,
  startingPrice,
  startingPriceFromBatches,
  toCheckoutItems,
  type RawBatch,
} from "./sectors";

const b = (o: Partial<RawBatch> & { id: string }): RawBatch => ({
  name: "Lote 1", price: 50, available_quantity: 10, is_active: false, sort_order: 0, sector_name: "Geral", ...o,
});

// Festival com 3 setores vendendo ao mesmo tempo
const festival: RawBatch[] = [
  b({ id: "p1", name: "Lote 1", price: 50, available_quantity: 0, sort_order: 0, sector_name: "Pista", status: "sold_out" }),
  b({ id: "p2", name: "Lote 2", price: 70, available_quantity: 40, sort_order: 1, sector_name: "Pista", is_active: true }),
  b({ id: "p3", name: "Lote 3", price: 90, available_quantity: 50, sort_order: 2, sector_name: "Pista" }),
  b({ id: "v1", name: "Lote 1", price: 150, available_quantity: 5, sort_order: 3, sector_name: "VIP", is_active: true }),
  b({ id: "v2", name: "Lote 2", price: 200, available_quantity: 20, sort_order: 4, sector_name: "VIP" }),
  b({ id: "c1", name: "Lote único", price: 40, available_quantity: 0, sort_order: 5, sector_name: "Camarote" }),
];

describe("nome do setor", () => {
  it("normaliza como o banco: apara, junta espaços, máx. 40, vazio => Geral", () => {
    expect(normalizeSectorName("  Área   VIP ")).toBe("Área VIP");
    expect(normalizeSectorName("")).toBe(DEFAULT_SECTOR);
    expect(normalizeSectorName(null)).toBe(DEFAULT_SECTOR);
    expect(normalizeSectorName("x".repeat(60))).toHaveLength(40);
  });

  it("selo some no setor padrão", () => {
    expect(sectorBadgeLabel("Geral")).toBeNull();
    expect(sectorBadgeLabel(undefined)).toBeNull();
    expect(sectorBadgeLabel(" VIP ")).toBe("VIP");
  });
});

describe("lote à venda por setor", () => {
  it("prefere o lote ativo com estoque; senão o primeiro com estoque pela ordem", () => {
    expect(pickCurrentBatch(festival.filter((x) => x.sector_name === "Pista"))?.id).toBe("p2");
    const semAtivo = [b({ id: "a", sort_order: 2 }), b({ id: "z", sort_order: 1 }), b({ id: "x", sort_order: 0, available_quantity: 0 })];
    expect(pickCurrentBatch(semAtivo)?.id).toBe("z");
    // ativo esgotado não segura a venda: vai para o próximo com estoque
    expect(pickCurrentBatch([b({ id: "a", is_active: true, available_quantity: 0 }), b({ id: "n", sort_order: 1 })])?.id).toBe("n");
  });

  it("cada setor tem o seu lote à venda, todos ao mesmo tempo, na ordem dos setores", () => {
    const offers = groupSectorOffers(festival);
    expect(offers.map((o) => o.sector)).toEqual(["Pista", "VIP", "Camarote"]);
    expect(offers[0]).toMatchObject({ batchId: "p2", batchName: "Lote 2", price: 70, available: 40, soldOut: false });
    expect(offers[1]).toMatchObject({ batchId: "v1", batchName: "Lote 1", price: 150, available: 5, soldOut: false });
    expect(offers[2]).toMatchObject({ sector: "Camarote", soldOut: true, available: 0 });
  });

  it("lotes sem setor (eventos antigos) ficam todos no 'Geral', com um único lote à venda", () => {
    const legacy = [b({ id: "l1", sector_name: undefined, is_active: true }), b({ id: "l2", sector_name: null, sort_order: 1, price: 80 })];
    const offers = groupSectorOffers(legacy);
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({ sector: "Geral", batchId: "l1", price: 50 });
    expect(isSingleGeneralSector(offers)).toBe(true);
    expect(isSingleGeneralSector(groupSectorOffers(festival))).toBe(false);
  });
});

describe('"a partir de"', () => {
  it("é o menor preço entre os lotes à venda de qualquer setor", () => {
    // Camarote (R$ 40) está esgotado e Pista Lote 3 (R$ 90) ainda não está à venda
    expect(startingPrice(groupSectorOffers(festival))).toBe(70);
    expect(startingPriceFromBatches(festival)).toBe(70);
  });

  it("um setor mais barato com estoque baixa o 'a partir de'", () => {
    const comMeia = [...festival, b({ id: "m1", price: 35, sector_name: "Meia-entrada", sort_order: 6 })];
    expect(startingPriceFromBatches(comMeia)).toBe(35);
  });

  it("tudo esgotado => null", () => {
    expect(startingPriceFromBatches([b({ id: "x", available_quantity: 0 })])).toBeNull();
    expect(startingPriceFromBatches([])).toBeNull();
  });
});

describe("carrinho multi-setor", () => {
  const offers = groupSectorOffers(festival);

  it("2x Pista + 1x VIP: soma por setor, subtotal, taxa de 5% e total", () => {
    const cart = computeCart(offers, { Pista: 2, VIP: 1 });
    expect(cart.lines).toEqual([
      { kind: "batch", sector: "Pista", batchId: "p2", batchName: "Lote 2", unitPrice: 70, quantity: 2, lineTotal: 140 },
      { kind: "batch", sector: "VIP", batchId: "v1", batchName: "Lote 1", unitPrice: 150, quantity: 1, lineTotal: 150 },
    ]);
    expect(cart.quantity).toBe(3);
    expect(cart.subtotal).toBe(290);
    expect(cart.serviceFee).toBe(14.5);
    expect(cart.total).toBe(304.5);
    expect(toCheckoutItems(cart)).toEqual([
      { batch_id: "p2", quantity: 2 },
      { batch_id: "v1", quantity: 1 },
    ]);
    expect(describeCart(cart)).toBe("2x Pista · 1x VIP");
  });

  it("taxa mínima de R$ 2,50 por pedido (não por setor)", () => {
    const cheap = groupSectorOffers([
      b({ id: "a", price: 10, sector_name: "Pista" }),
      b({ id: "c", price: 15, sector_name: "VIP", sort_order: 1 }),
    ]);
    const cart = computeCart(cheap, { Pista: 1, VIP: 1 });
    expect(cart.subtotal).toBe(25);
    expect(cart.serviceFee).toBe(2.5);
    expect(cart.total).toBe(27.5);
  });

  it("evento com taxa absorvida: sem taxa", () => {
    const cart = computeCart(offers, { Pista: 2, VIP: 1 }, true);
    expect(cart.serviceFee).toBe(0);
    expect(cart.total).toBe(290);
  });

  it("calcula em centavos (sem erro de ponto flutuante) igual ao banco", () => {
    const odd = groupSectorOffers([b({ id: "a", price: 33.33 }), b({ id: "c", price: 0.1, sector_name: "VIP", sort_order: 1 })]);
    const cart = computeCart(odd, { Geral: 3, VIP: 3 });
    expect(cart.subtotal).toBe(100.29);
    expect(cart.serviceFee).toBe(5.01); // round(10029 * 0.05) = 501
    expect(cart.total).toBe(105.3);
    expect(serviceFeeCents(9999)).toBe(500);
    expect(serviceFeeCents(0)).toBe(0);
  });

  it("ignora setores zerados ou esgotados", () => {
    const cart = computeCart(offers, { Pista: 0, VIP: 0, Camarote: 3 });
    expect(cart.lines).toEqual([]);
    expect(cart.total).toBe(0);
  });

  it("limita pelo estoque do lote do setor e por 10 ingressos no pedido (somando setores)", () => {
    let q = initialQuantities(offers);
    expect(q).toEqual({ Pista: 0, VIP: 0, Camarote: 0 });
    for (let i = 0; i < 8; i++) q = changeSectorQuantity(offers, q, "VIP", 1);
    expect(q.VIP).toBe(5); // só restam 5 no VIP Lote 1
    for (let i = 0; i < 12; i++) q = changeSectorQuantity(offers, q, "Pista", 1);
    expect(q.Pista).toBe(5); // 5 VIP + 5 Pista = 10
    expect(maxForSector(offers[0], q)).toBe(5);
    expect(changeSectorQuantity(offers, q, "Camarote", 1).Camarote).toBe(0); // esgotado
    q = changeSectorQuantity(offers, q, "VIP", -10);
    expect(q.VIP).toBe(0);
  });

  it("um único setor começa com 1 ingresso (como antes); com vários, o comprador escolhe", () => {
    expect(initialQuantities(groupSectorOffers([b({ id: "a" })]))).toEqual({ Geral: 1 });
    expect(initialQuantities(groupSectorOffers([b({ id: "a", available_quantity: 0 })]))).toEqual({ Geral: 0 });
  });

  it("setor padrão não aparece no resumo curto", () => {
    const single = groupSectorOffers([b({ id: "a" })]);
    expect(describeCart(computeCart(single, { Geral: 2 }))).toBe("");
  });
});

describe("evento sem `sectors` (formato antigo)", () => {
  it("vira um único setor Geral com o lote ativo", () => {
    expect(offersFromEvent({ price: 50, availableTickets: 7, activeBatchId: "b1", activeBatchName: "Lote 1" })).toEqual([
      { sector: "Geral", batchId: "b1", batchName: "Lote 1", price: 50, available: 7, soldOut: false },
    ]);
    expect(offersFromEvent({ price: 50, availableTickets: 0 })[0].soldOut).toBe(true);
  });
});

describe("formulários do organizador", () => {
  type Row = { name: string; sector: string; is_active: boolean };
  const rows: Row[] = [
    { name: "Lote 1", sector: "Pista", is_active: true },
    { name: "Lote 1", sector: "VIP", is_active: true },
    { name: "Lote 2", sector: "Pista", is_active: false },
  ];
  const sec = (r: Row) => r.sector;

  it("sequência de lotes independente por setor", () => {
    expect(nextBatchName(rows, sec, "Pista")).toBe("Lote 3");
    expect(nextBatchName(rows, sec, "VIP")).toBe("Lote 2");
    expect(nextBatchName(rows, sec, "Camarote")).toBe("Lote 1");
  });

  it("agrupa e ordena por setor mantendo a ordem dos lotes", () => {
    expect(groupRowsBySector(rows, sec).map((g) => [g.sector, g.items.map((i) => i.index)])).toEqual([
      ["Pista", [0, 2]],
      ["VIP", [1]],
    ]);
    expect(orderRowsBySector(rows, sec).map((r) => `${r.sector}/${r.name}`)).toEqual(["Pista/Lote 1", "Pista/Lote 2", "VIP/Lote 1"]);
  });

  it("sugere o próximo setor ainda não usado", () => {
    expect(nextSectorSuggestion(["Geral"])).toBe("Pista");
    expect(nextSectorSuggestion(["pista", "VIP"])).toBe("Camarote");
    expect(nextSectorSuggestion(["Pista", "VIP", "Camarote", "Backstage"])).toBe("Setor 5");
  });

  it("no máximo um lote ativo por setor", () => {
    const moved = [...rows, { name: "Lote 3", sector: "VIP", is_active: true }];
    expect(keepOneActivePerSector(moved, sec).map((r) => r.is_active)).toEqual([true, true, false, false]);
  });
});
