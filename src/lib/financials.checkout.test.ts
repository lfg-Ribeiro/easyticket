import { describe, expect, it } from "vitest";
import {
  ASAAS_PROMO_RATES,
  ASAAS_RATES,
  MERCADO_PAGO_PREVIEW_RATES,
  PLATFORM_FEE_MIN_PER_ORDER,
  calculateOrderTotals,
  calculatePlatformFee,
  calculatePlatformFeeCents,
  estimateGatewayFee,
  estimateOrderMargin,
  isMinimumPlatformFee,
  serviceFeeLabel,
} from "./financials";
import { computeCart, serviceFeeCents, type SectorOffer } from "./sectors";

describe("calculatePlatformFee — 5% do subtotal, mínimo de R$ 2,50 por pedido", () => {
  it.each([
    [20, 2.5], // 5% = 1,00 → vale o mínimo
    [49.99, 2.5],
    [50, 2.5], // 5% = 2,50 exatamente
    [50.1, 2.51], // 2,505 → arredonda para cima, como o round() do Postgres
    [100, 5],
    [250, 12.5],
    [999.99, 50],
  ])("R$ %s → taxa R$ %s", (subtotal, fee) => {
    expect(calculatePlatformFee(subtotal)).toBe(fee);
  });

  it("carrinho vazio não tem taxa", () => {
    expect(calculatePlatformFee(0)).toBe(0);
    expect(calculatePlatformFee(-10)).toBe(0);
    expect(calculatePlatformFee(Number.NaN)).toBe(0);
  });

  it("é por PEDIDO (não por ingresso): 4 ingressos de R$ 10 pagam R$ 2,50", () => {
    expect(calculatePlatformFee(4 * 10)).toBe(PLATFORM_FEE_MIN_PER_ORDER);
  });

  it("à prova de ponto flutuante (0,1 + 0,2)", () => {
    expect(calculateOrderTotals({ subtotal: 0.1 + 0.2 }).buyerTotal).toBe(2.8);
    expect(calculateOrderTotals({ subtotal: 19.9 * 3 }).buyerTotal).toBe(62.69); // 59,70 + 2,985 → 2,99
  });

  it("zero mudança nos totais: igual à fórmula antiga do checkout em TODOS os centavos até R$ 20.000", () => {
    const legacy = (cents: number) => (cents <= 0 ? 0 : Math.max(Math.round(cents * 0.05), 250));
    let mismatches = 0;
    for (let cents = 0; cents <= 2_000_000; cents++) {
      if (calculatePlatformFeeCents(cents) !== legacy(cents)) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("igual ao round(subtotal * 0.05, 2) do Postgres (meio para cima) nos casos de borda", () => {
    // valores conferidos na RPC reserve_order_items: greatest(round(v_subtotal * 0.05, 2), 2.50)
    expect(calculatePlatformFee(20.1)).toBe(2.5); // round(1.005, 2) = 1.01 → mínimo
    expect(calculatePlatformFee(50.3)).toBe(2.52); // round(2.515, 2) = 2.52
    expect(calculatePlatformFee(123.45)).toBe(6.17); // round(6.1725, 2) = 6.17
    expect(calculatePlatformFee(123.5)).toBe(6.18); // round(6.175, 2) = 6.18
  });
});

describe("calculateOrderTotals", () => {
  it.each([
    // subtotal, taxa, total comprador (paga), repasse (paga), total comprador (absorvida), repasse (absorvida)
    [20, 2.5, 22.5, 20, 20, 17.5],
    [50, 2.5, 52.5, 50, 50, 47.5],
    [100, 5, 105, 100, 100, 95],
    [250, 12.5, 262.5, 250, 250, 237.5],
  ])("R$ %s", (subtotal, fee, buyerPays, organizerGets, buyerPaysAbsorbed, organizerGetsAbsorbed) => {
    expect(calculateOrderTotals({ subtotal, feeAbsorbed: false, paymentMethod: "pix" })).toEqual({
      subtotal,
      platformFee: fee,
      buyerFee: fee,
      buyerTotal: buyerPays,
      organizerReceives: organizerGets,
      paymentMethod: "pix",
    });
    expect(calculateOrderTotals({ subtotal, feeAbsorbed: true, paymentMethod: "card" })).toEqual({
      subtotal,
      platformFee: fee,
      buyerFee: 0,
      buyerTotal: buyerPaysAbsorbed,
      organizerReceives: organizerGetsAbsorbed,
      paymentMethod: "card",
    });
  });

  it("Pix e cartão têm o mesmo total para o comprador", () => {
    for (const subtotal of [20, 50, 100, 250, 333.33]) {
      expect(calculateOrderTotals({ subtotal, paymentMethod: "pix" }).buyerTotal).toBe(
        calculateOrderTotals({ subtotal, paymentMethod: "card" }).buyerTotal,
      );
    }
  });

  it("bate com o carrinho (computeCart) — o valor do botão Pagar não muda", () => {
    const offer = (sector: string, price: number): SectorOffer => ({
      sector,
      batchId: `b-${sector}`,
      batchName: "Lote 1",
      price,
      available: 100,
      soldOut: false,
    });
    const offers = [offer("Pista", 19.9), offer("VIP", 35), offer("Camarote", 120.5), offer("Backstage", 0.99)];
    const carts = [
      { Pista: 1 },
      { Pista: 2, VIP: 1 },
      { VIP: 3, Camarote: 2 },
      { Backstage: 7 },
      { Pista: 4, VIP: 2, Camarote: 1, Backstage: 3 },
    ];
    for (const quantities of carts) {
      for (const feeAbsorbed of [false, true]) {
        const cart = computeCart(offers, quantities, feeAbsorbed);
        const totals = calculateOrderTotals({ subtotal: cart.subtotal, feeAbsorbed });
        expect(totals.buyerTotal).toBe(cart.total);
        expect(totals.buyerFee).toBe(cart.serviceFee);
      }
    }
    expect(serviceFeeCents(9999)).toBe(500);
    expect(serviceFeeCents(9999, true)).toBe(0);
  });
});

describe("serviceFeeLabel — '(5%)' só quando é mesmo 5%", () => {
  it("abaixo de R$ 49,90 vale o mínimo (a partir daí os 5% já arredondam para R$ 2,50)", () => {
    expect(isMinimumPlatformFee(20)).toBe(true);
    expect(isMinimumPlatformFee(49.89)).toBe(true);
    expect(isMinimumPlatformFee(49.9)).toBe(false);
    expect(isMinimumPlatformFee(50)).toBe(false);
    expect(isMinimumPlatformFee(0)).toBe(false);
    expect(serviceFeeLabel({ subtotal: 20 })).toBe("Taxa de serviço (mínima)");
    expect(serviceFeeLabel({ subtotal: 50 })).toBe("Taxa de serviço (5%)");
    expect(serviceFeeLabel({ subtotal: 250 })).toBe("Taxa de serviço (5%)");
  });

  it("taxa absorvida: sem percentual", () => {
    expect(serviceFeeLabel({ subtotal: 20, feeAbsorbed: true })).toBe("Taxa de serviço");
  });
});

describe("estimateGatewayFee — só estimativa (não muda nenhum valor cobrado)", () => {
  it("Asaas Pix: R$ 1,99 fixo; nunca maior que a cobrança", () => {
    expect(estimateGatewayFee(22.5, "pix")).toBe(1.99);
    expect(estimateGatewayFee(262.5, "pix")).toBe(1.99);
    expect(estimateGatewayFee(0.5, "pix")).toBe(0.5);
    expect(estimateGatewayFee(0, "pix")).toBe(0);
  });

  it("Asaas cartão: R$ 0,49 + percentual da faixa de parcelas", () => {
    expect(estimateGatewayFee(22.5, "card")).toBe(1.16); // 0,49 + 2,99% (0,67)
    expect(estimateGatewayFee(105, "card")).toBe(3.63); // 0,49 + 3,14
    expect(estimateGatewayFee(105, "card", { installments: 3 })).toBe(4.15); // 0,49 + 3,49% (3,66)
    expect(estimateGatewayFee(105, "card", { installments: 10 })).toBe(4.68); // 0,49 + 3,99% (4,19)
    expect(estimateGatewayFee(105, "card", { installments: 15 })).toBe(4.99); // 0,49 + 4,29% (4,50)
    expect(estimateGatewayFee(105, "card", { installments: 40 })).toBe(4.99); // acima da tabela: última faixa
  });

  it("tabelas parametrizadas: promoção Asaas e prévia Mercado Pago", () => {
    expect(estimateGatewayFee(22.5, "pix", { rates: ASAAS_PROMO_RATES })).toBe(0.99);
    expect(estimateGatewayFee(22.5, "card", { rates: ASAAS_PROMO_RATES })).toBe(0.94); // 0,49 + 1,99% (0,45)
    expect(estimateGatewayFee(22.5, "pix", { rates: MERCADO_PAGO_PREVIEW_RATES })).toBe(0.22); // 0,99%
    expect(estimateGatewayFee(22.5, "card", { rates: MERCADO_PAGO_PREVIEW_RATES })).toBe(1.12); // 4,98%
    expect(ASAAS_RATES.source).toMatch(/^https:\/\/www\.asaas\.com\//);
  });
});

describe("estimateOrderMargin — taxa de serviço − custo do gateway (Asaas, tabela padrão)", () => {
  const margin = (subtotal: number, paymentMethod: "pix" | "card", feeAbsorbed = false) =>
    estimateOrderMargin({ subtotal, paymentMethod, feeAbsorbed });

  it.each([
    // subtotal, margem Pix, margem cartão à vista
    [20, 0.51, 1.34],
    [50, 0.51, 0.44],
    [100, 3.01, 1.37],
    [250, 10.51, 4.16],
  ])("R$ %s → Pix R$ %s · cartão R$ %s", (subtotal, pix, card) => {
    expect(margin(subtotal, "pix").platformMargin).toBe(pix);
    expect(margin(subtotal, "card").platformMargin).toBe(card);
  });

  it("devolve os totais junto (o custo do gateway incide sobre o total cobrado)", () => {
    expect(margin(20, "card")).toEqual({
      subtotal: 20,
      platformFee: 2.5,
      buyerFee: 2.5,
      buyerTotal: 22.5,
      organizerReceives: 20,
      paymentMethod: "card",
      gatewayFee: 1.16,
      platformMargin: 1.34,
    });
  });

  it("taxa absorvida: o gateway incide só sobre o subtotal", () => {
    const r = margin(100, "card", true);
    expect(r.buyerTotal).toBe(100);
    expect(r.gatewayFee).toBe(3.48); // 0,49 + 2,99
    expect(r.platformMargin).toBe(1.52);
  });

  it("prévia Mercado Pago (cartão na hora, 4,98%): a taxa de 5% não cobre o custo a partir de ~R$ 48", () => {
    const mp = (subtotal: number) =>
      estimateOrderMargin({ subtotal, paymentMethod: "card" }, { rates: MERCADO_PAGO_PREVIEW_RATES }).platformMargin;
    expect(mp(20)).toBe(1.38);
    expect(mp(47)).toBeGreaterThan(0);
    expect(mp(50)).toBeLessThan(0);
    expect(mp(250)).toBe(-0.57); // 12,50 − 4,98% de 262,50 (13,07)
  });
});
