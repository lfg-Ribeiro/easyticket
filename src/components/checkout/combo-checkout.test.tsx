import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CheckoutPanel } from "./CheckoutPanel";
import { CheckoutDrawer } from "./CheckoutDrawer";
import type { Event } from "@/types/event";
import { groupSectorOffers } from "@/lib/sectors";
import { toComboOffers } from "@/lib/combos";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    rpc: vi.fn(async () => ({ data: null, error: null })),
    from: vi.fn(),
  },
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast }));

const combos = toComboOffers([
  {
    id: "c-auto",
    title: "Combo Esquenta + Festa",
    description: "Esquenta hoje e festa no sábado",
    price: 110,
    available_quantity: 10,
    primary_sector_name: "VIP",
    auto_generate_partner_ticket: true,
    partner_event: { id: "x", title: "Festa Principal", event_date: "2026-12-20" },
    partner_batch: { name: "Lote 1", sector_name: "Pista", available_quantity: 2 },
  },
  {
    id: "c-ext",
    title: "Combo Bar Parceiro",
    price: 70,
    available_quantity: 5,
    auto_generate_partner_ticket: false,
    partner_instructions: "Apresente este QR Code no bar parceiro até 01h",
  },
]);

const base: Event = {
  id: "e1", title: "Esquenta", description: "", date: "2026-12-19", time: "22:00", location: "Foz", venue: "Arena",
  image: "/c.png", price: 50, category: "Festa", availableTickets: 100, organizer: "",
};
const withSectors: Event = {
  ...base,
  sectors: groupSectorOffers([
    { id: "p1", name: "Lote 1", price: 50, available_quantity: 100, sector_name: "Pista", is_active: true },
    { id: "v1", name: "Lote 1", price: 150, available_quantity: 20, sector_name: "VIP", sort_order: 1, is_active: true },
  ]),
  combos,
};

const type = (container: HTMLElement, id: string, value: string) =>
  fireEvent.change(container.querySelector(`#${id}`) as HTMLInputElement, { target: { value } });
const fillBuyer = (container: HTMLElement) => {
  type(container, "p-name", "Ana Souza");
  type(container, "p-email", "ana@email.com");
  type(container, "p-cpf", "52998224725");
  type(container, "p-phone", "11999998888");
};
const renderPanel = (event: Event) =>
  render(
    <MemoryRouter>
      <CheckoutPanel event={event} />
    </MemoryRouter>,
  );

beforeEach(() => {
  toast.mockReset();
  invoke.mockReset().mockResolvedValue({ data: { error: "parou aqui" }, error: null });
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("Checkout com combos promocionais", () => {
  it("mostra os combos em destaque com selo COMBO, o que inclui, preço e instruções", () => {
    renderPanel(withSectors);
    const auto = screen.getByTestId("combo-c-auto");
    expect(within(auto).getByTestId("combo-badge")).toHaveTextContent(/combo/i);
    expect(auto).toHaveTextContent("Combo Esquenta + Festa");
    expect(auto).toHaveTextContent("Inclui: 1 ingresso VIP neste evento + 1 ingresso Pista para Festa Principal (20/12)");
    expect(auto).toHaveTextContent(/R\$\s110,00/);
    expect(screen.getByTestId("combo-c-ext")).toHaveTextContent("No parceiro: Apresente este QR Code no bar parceiro até 01h");
    // setores avulsos continuam lá
    expect(screen.getByTestId("sector-Pista")).toBeInTheDocument();
    expect(screen.getByText("Ingressos avulsos")).toBeInTheDocument();
  });

  it("combo + setor avulso no mesmo carrinho: resumo, taxa e total", () => {
    renderPanel(withSectors);
    fireEvent.click(screen.getByRole("button", { name: "Aumentar Pista" }));
    fireEvent.click(screen.getByRole("button", { name: "Aumentar Pista" }));
    fireEvent.click(screen.getByRole("button", { name: "Aumentar combo Combo Esquenta + Festa" }));
    const summary = screen.getByTestId("checkout-summary");
    expect(summary).toHaveTextContent(/2x Pista · Lote 1\s*R\$\s100,00/);
    expect(summary).toHaveTextContent(/1x Combo Esquenta \+ Festa\s*R\$\s110,00/);
    expect(summary).toHaveTextContent(/Subtotal \(3x\)\s*R\$\s210,00/);
    expect(summary).toHaveTextContent(/Taxa de serviço \(5%\)\s*R\$\s10,50/);
    expect(summary).toHaveTextContent(/Total\s*R\$\s220,50/);
  });

  it("não passa do estoque do evento parceiro", () => {
    renderPanel(withSectors);
    const plus = screen.getByRole("button", { name: "Aumentar combo Combo Esquenta + Festa" });
    for (let i = 0; i < 5; i++) fireEvent.click(plus);
    expect(within(screen.getByTestId("combo-c-auto")).getByText("2")).toBeInTheDocument();
    expect(plus).toBeDisabled();
  });

  it("envia combo_id e batch_id (sem preço) e nunca o formato antigo", async () => {
    const { container } = renderPanel(withSectors);
    fireEvent.click(screen.getByRole("button", { name: "Aumentar VIP" }));
    fireEvent.click(screen.getByRole("button", { name: "Aumentar combo Combo Bar Parceiro" }));
    fillBuyer(container);
    fireEvent.click(screen.getByRole("button", { name: /gerar qr code pix/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    const body = invoke.mock.calls[0][1].body;
    expect(body.items).toEqual([
      { batch_id: "v1", quantity: 1 },
      { combo_id: "c-ext", quantity: 1 },
    ]);
    expect(body).not.toHaveProperty("batch_id");
    expect(body).not.toHaveProperty("quantity");
    expect(JSON.stringify(body)).not.toMatch(/price|total|amount/);
  });

  it("evento de setor único com combo: dá para comprar só o combo (sem campos antigos no corpo)", async () => {
    const event: Event = { ...base, activeBatchId: "b1", activeBatchName: "Lote 1", combos: [combos[1]] };
    const { container } = renderPanel(event);
    expect(screen.queryByText("Quantidade")).not.toBeInTheDocument();
    expect(screen.getByTestId("sector-Geral")).toHaveTextContent("Lote 1");
    fireEvent.click(screen.getByRole("button", { name: "Aumentar combo Combo Bar Parceiro" }));
    fillBuyer(container);
    fireEvent.click(screen.getByRole("button", { name: /gerar qr code pix/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    const body = invoke.mock.calls[0][1].body;
    expect(body.items).toEqual([{ combo_id: "c-ext", quantity: 1 }]);
    expect(body).not.toHaveProperty("batch_id");
    expect(body).not.toHaveProperty("quantity");
  });

  it("combo esgotado (parceiro sem estoque) aparece como Esgotado, sem botões", () => {
    const soldOut = toComboOffers([{ id: "c0", title: "Combo Lotado", price: 1, available_quantity: 3, auto_generate_partner_ticket: true,
      partner_event: { title: "X" }, partner_batch: { name: "L", sector_name: "Pista", available_quantity: 0 } }]);
    renderPanel({ ...withSectors, combos: soldOut });
    const card = screen.getByTestId("combo-c0");
    expect(card).toHaveTextContent("Esgotado");
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
  });

  it("drawer no celular: combos com botões de 44px", () => {
    render(
      <MemoryRouter>
        <CheckoutDrawer event={withSectors} open onOpenChange={() => {}} />
      </MemoryRouter>,
    );
    const dialog = screen.getByRole("dialog");
    const plus = within(dialog).getByRole("button", { name: "Aumentar combo Combo Esquenta + Festa" });
    expect(plus).toHaveClass("min-h-[44px]");
    fireEvent.click(plus);
    expect(within(dialog).getByTestId("checkout-summary")).toHaveTextContent(/Total\s*R\$\s115,50/);
  });
});
