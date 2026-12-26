import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CheckoutSummary } from "./SectorTicketSelector";
import { computeCart, type SectorOffer } from "@/lib/sectors";

const offer = (price: number): SectorOffer => ({ sector: "Geral", batchId: "b1", batchName: "Lote 1", price, available: 50, soldOut: false });
const renderSummary = (price: number, qty: number, feeAbsorbed = false) =>
  render(<CheckoutSummary cart={computeCart([offer(price)], { Geral: qty }, feeAbsorbed)} single feeAbsorbed={feeAbsorbed} />);

describe("CheckoutSummary — rótulo e valores da taxa (regra única de src/lib/financials.ts)", () => {
  it("pedido de R$ 20: taxa mínima de R$ 2,50 (o rótulo não diz 5%)", () => {
    renderSummary(20, 1);
    const summary = screen.getByTestId("checkout-summary");
    expect(summary).toHaveTextContent(/Taxa de serviço \(mínima\)\s*R\$\s2,50/);
    expect(summary).toHaveTextContent(/Total\s*R\$\s22,50/);
  });

  it("pedido de R$ 100: 5% (R$ 5,00)", () => {
    renderSummary(50, 2);
    const summary = screen.getByTestId("checkout-summary");
    expect(summary).toHaveTextContent(/Taxa de serviço \(5%\)\s*R\$\s5,00/);
    expect(summary).toHaveTextContent(/Total\s*R\$\s105,00/);
  });

  it("taxa absorvida: 'Grátis' e total = subtotal", () => {
    renderSummary(20, 1, true);
    const summary = screen.getByTestId("checkout-summary");
    expect(summary).toHaveTextContent(/Taxa de serviço\s*Grátis/);
    expect(summary).toHaveTextContent(/Total\s*R\$\s20,00/);
  });
});
