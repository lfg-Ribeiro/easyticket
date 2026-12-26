import { describe, it, expect } from "vitest";
import { classifyPaymentCheck, isPaidOrderStatus, isPaymentConfirmed, PAID_ASAAS_STATUSES } from "./payment-status";

describe("isPaymentConfirmed", () => {
  it("accepts a PIX written off manually in the Asaas dashboard", () => {
    expect(isPaymentConfirmed({ asaas_status: "RECEIVED_IN_CASH" })).toBe(true);
    expect(isPaymentConfirmed({ status: "received_in_cash" })).toBe(true);
  });

  it("accepts RECEIVED and CONFIRMED", () => {
    expect(isPaymentConfirmed({ asaas_status: "RECEIVED" })).toBe(true);
    expect(isPaymentConfirmed({ asaas_status: "CONFIRMED" })).toBe(true);
    expect(isPaymentConfirmed({ status: "confirmed" })).toBe(true);
    expect(isPaymentConfirmed({ confirmed: true })).toBe(true);
  });

  it("rejects unpaid statuses", () => {
    expect(isPaymentConfirmed({ status: "pending", asaas_status: "PENDING" })).toBe(false);
    expect(isPaymentConfirmed({ status: "overdue", asaas_status: "OVERDUE" })).toBe(false);
    expect(isPaymentConfirmed({ status: "awaiting_payment" })).toBe(false);
    expect(isPaymentConfirmed(undefined)).toBe(false);
  });

  it("lists the three paid Asaas statuses", () => {
    expect([...PAID_ASAAS_STATUSES].sort()).toEqual(
      ["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"].sort(),
    );
  });
});

describe("classifyPaymentCheck (tela pós-compra)", () => {
  it("pago => confirmed (inclusive o mock sem Asaas)", () => {
    expect(classifyPaymentCheck({ status: "confirmed", asaas_status: "RECEIVED" })).toBe("confirmed");
    expect(classifyPaymentCheck({ status: "CONFIRMED" })).toBe("confirmed");
  });

  it("PIX vencido => expired", () => {
    expect(classifyPaymentCheck({ status: "overdue", asaas_status: "OVERDUE" })).toBe("expired");
    expect(classifyPaymentCheck({ status: "expired" })).toBe("expired");
  });

  it("estorno, contestação, negativação ou cancelamento => failed", () => {
    for (const s of ["REFUNDED", "REFUND_REQUESTED", "REFUND_IN_PROGRESS", "CHARGEBACK_REQUESTED", "CHARGEBACK_DISPUTE", "AWAITING_CHARGEBACK_REVERSAL", "DUNNING_REQUESTED", "DUNNING_RECEIVED"]) {
      expect(classifyPaymentCheck({ status: s.toLowerCase(), asaas_status: s })).toBe("failed");
    }
    expect(classifyPaymentCheck({ status: "cancelled" })).toBe("failed");
  });

  it("pendente, em análise, desconhecido ou vazio => pending (continua verificando)", () => {
    expect(classifyPaymentCheck({ status: "pending", asaas_status: "PENDING" })).toBe("pending");
    expect(classifyPaymentCheck({ status: "awaiting_risk_analysis", asaas_status: "AWAITING_RISK_ANALYSIS" })).toBe("pending");
    expect(classifyPaymentCheck({ status: "algo_novo" })).toBe("pending");
    expect(classifyPaymentCheck(null)).toBe("pending");
  });

  it("isPaidOrderStatus: status de pedido pago no banco", () => {
    expect(isPaidOrderStatus("confirmed")).toBe(true);
    expect(isPaidOrderStatus("PAID")).toBe(true);
    expect(isPaidOrderStatus("approved")).toBe(true);
    expect(isPaidOrderStatus("pending")).toBe(false);
    expect(isPaidOrderStatus("expired")).toBe(false);
    expect(isPaidOrderStatus(null)).toBe(false);
  });
});
