import { describe, expect, it } from "vitest";
import {
  isPaidSaleOrder,
  mergeSummaries,
  officialPlatformFee,
  orderFinancials,
  orderPlatformFee,
  orderSubtotal,
  summarizeOrders,
  summarizeOrdersByEvent,
  totalsFromResponse,
} from "./financials";

describe("regra oficial por pedido", () => {
  it("subtotal: order.subtotal; sem ele, total - taxa gravada", () => {
    expect(orderSubtotal({ subtotal: "100.00", total_amount: 105 })).toBe(100);
    expect(orderSubtotal({ subtotal: null, total_amount: 105, platform_fee: 5 })).toBe(100);
    // pedido antigo: platform_fee 0 (default) e taxa em service_fee
    expect(orderSubtotal({ subtotal: null, total_amount: 105, platform_fee: 0, service_fee: 5 })).toBe(100);
    expect(orderSubtotal({ total_amount: 50 })).toBe(50);
  });

  it("taxa: a gravada; nula/zerada => max(subtotal * 5%, ingressos * R$ 2,50)", () => {
    expect(orderPlatformFee({ subtotal: 100, quantity: 2, platform_fee: 5 })).toBe(5);
    expect(orderPlatformFee({ subtotal: 100, quantity: 2, platform_fee: 0, service_fee: 6 })).toBe(6);
    expect(orderPlatformFee({ subtotal: 100, quantity: 2, platform_fee: 0 })).toBe(5); // 5% de 100 = 5 > 2 x 2,50
    expect(orderPlatformFee({ subtotal: 30, quantity: 3, platform_fee: null })).toBe(7.5); // 3 x 2,50 > 1,50
    expect(officialPlatformFee(999.99, 1)).toBe(50);
    expect(officialPlatformFee(0, 0)).toBe(0);
  });

  it("comprador paga a taxa: Bruto = subtotal + taxa; Líquido = subtotal", () => {
    expect(orderFinancials({ subtotal: 200, quantity: 2, platform_fee: 10 })).toEqual({
      tickets: 2, ticketsSubtotal: 200, platformFees: 10, grossTotal: 210, producerNet: 200,
    });
  });

  it("taxa absorvida pelo organizador: Bruto = subtotal; taxa sai do Líquido", () => {
    expect(orderFinancials({ subtotal: 200, total_amount: 200, quantity: 2, platform_fee: 0, fee_absorbed: true })).toEqual({
      tickets: 2, ticketsSubtotal: 200, platformFees: 10, grossTotal: 200, producerNet: 190,
    });
  });

  it("só pedidos pagos; cortesias e pedidos sem id nunca entram", () => {
    expect(isPaidSaleOrder({ payment_status: "confirmed" })).toBe(true);
    expect(isPaidSaleOrder({ payment_status: "PAID" })).toBe(true);
    expect(isPaidSaleOrder({ payment_status: "approved" })).toBe(true);
    for (const status of ["pending", "expired", "cancelled", "refunded", null]) {
      expect(isPaidSaleOrder({ payment_status: status })).toBe(false);
    }
    expect(isPaidSaleOrder({ payment_status: "confirmed", is_complimentary: true })).toBe(false);
    expect(isPaidSaleOrder({ id: null, payment_status: "confirmed" })).toBe(false);
  });
});

describe("somatórios", () => {
  const orders = [
    { id: "1", event_id: "a", payment_status: "confirmed", quantity: 2, subtotal: 100, total_amount: 105, platform_fee: 5 },
    { id: "2", event_id: "a", payment_status: "paid", quantity: 3, subtotal: 30, total_amount: 30, platform_fee: 0, service_fee: 0 }, // antigo sem taxa
    { id: "3", event_id: "b", payment_status: "confirmed", quantity: 1, subtotal: 80, total_amount: 80, platform_fee: 0, fee_absorbed: true },
    { id: "4", event_id: "a", payment_status: "pending", quantity: 9, subtotal: 900, total_amount: 945, platform_fee: 45 },
    { id: "5", event_id: "b", payment_status: "confirmed", quantity: 5, subtotal: 0, total_amount: 0, is_complimentary: true },
  ];

  it("Total Bruto = Líquido + Taxas (quando o comprador paga a taxa) e em centavos exatos", () => {
    const s = summarizeOrders(orders);
    // pedido 1: 100 + 5 | pedido 2: 30 + 7,50 (fallback 3 x 2,50) | pedido 3 (absorvida): 80, taxa 4,00
    expect(s).toEqual({
      orders: 3,
      tickets: 6,
      ticketsSubtotal: 210,
      platformFees: 16.5,
      grossTotal: 222.5,
      producerNet: 206,
    });
  });

  it("por evento + soma dos eventos = total", () => {
    const byEvent = summarizeOrdersByEvent(orders);
    expect(byEvent.a).toMatchObject({ tickets: 5, grossTotal: 142.5, platformFees: 12.5, producerNet: 130 });
    expect(byEvent.b).toMatchObject({ tickets: 1, grossTotal: 80, platformFees: 4, producerNet: 76 });
    expect(mergeSummaries(Object.values(byEvent))).toEqual(summarizeOrders(orders));
  });

  it("resposta antiga da função (antes do redeploy) também vira os três valores", () => {
    expect(totalsFromResponse({ total_revenue: 700, total_fees: 35, total_tickets: 7, total_checkins: 1 })).toMatchObject({
      grossTotal: 735, platformFees: 35, producerNet: 700, tickets: 7, checkins: 1,
    });
  });
});
