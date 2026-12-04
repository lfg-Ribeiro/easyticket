import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CheckoutPanel } from "./CheckoutPanel";
import { CheckoutDrawer } from "./CheckoutDrawer";
import type { Event } from "@/types/event";
import { groupSectorOffers } from "@/lib/sectors";

const invoke = vi.fn();
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    rpc: (...args: unknown[]) => rpc(...args),
    from: vi.fn(),
  },
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast }));

const base: Event = {
  id: "e1",
  title: "Festival",
  description: "",
  date: "2026-12-20",
  time: "22:00",
  location: "Foz do Iguaçu",
  venue: "Arena",
  image: "/cover.png",
  price: 70,
  category: "Festival",
  availableTickets: 45,
  organizer: "",
  showRemainingTickets: true,
};

const multi: Event = {
  ...base,
  sectors: groupSectorOffers([
    { id: "p1", name: "Lote 1", price: 50, available_quantity: 0, sort_order: 0, sector_name: "Pista" },
    { id: "p2", name: "Lote 2", price: 70, available_quantity: 40, sort_order: 1, sector_name: "Pista", is_active: true },
    { id: "v1", name: "Lote 1", price: 150, available_quantity: 5, sort_order: 2, sector_name: "VIP", is_active: true },
    { id: "c1", name: "Lote 1", price: 300, available_quantity: 0, sort_order: 3, sector_name: "Camarote" },
  ]),
};

const type = (container: HTMLElement, id: string, value: string) =>
  fireEvent.change(container.querySelector(`#${id}`) as HTMLInputElement, { target: { value } });
const fillBuyer = (container: HTMLElement, prefix: string) => {
  type(container, `${prefix}-name`, "Ana Souza");
  type(container, `${prefix}-email`, "ana@email.com");
  type(container, `${prefix}-cpf`, "52998224725");
  type(container, `${prefix}-phone`, "11999998888");
};

const renderPanel = (event: Event) =>
  render(
    <MemoryRouter>
      <CheckoutPanel event={event} />
    </MemoryRouter>,
  );

beforeEach(() => {
  toast.mockReset();
  rpc.mockReset().mockResolvedValue({ data: null, error: null });
  invoke.mockReset().mockResolvedValue({ data: { error: "parou aqui" }, error: null });
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("Checkout multi-setor (desktop)", () => {
  it("mostra o lote atual de cada setor ao mesmo tempo, com preço, disponibilidade e esgotado", () => {
    renderPanel(multi);
    const pista = screen.getByTestId("sector-Pista");
    expect(pista).toHaveTextContent("Lote 2");
    expect(pista).toHaveTextContent(/R\$\s70,00/);
    expect(pista).toHaveTextContent("Restam 40 ingressos");
    expect(screen.getByTestId("sector-VIP")).toHaveTextContent(/R\$\s150,00/);
    const camarote = screen.getByTestId("sector-Camarote");
    expect(camarote).toHaveTextContent("Esgotado");
    expect(within(camarote).queryByRole("button")).not.toBeInTheDocument();
  });

  it("2x Pista + 1x VIP: resumo por setor, subtotal, taxa e total", () => {
    renderPanel(multi);
    fireEvent.click(screen.getByRole("button", { name: "Aumentar Pista" }));
    fireEvent.click(screen.getByRole("button", { name: "Aumentar Pista" }));
    fireEvent.click(screen.getByRole("button", { name: "Aumentar VIP" }));

    const summary = screen.getByTestId("checkout-summary");
    expect(summary).toHaveTextContent(/2x Pista · Lote 2\s*R\$\s140,00/);
    expect(summary).toHaveTextContent(/1x VIP · Lote 1\s*R\$\s150,00/);
    expect(summary).toHaveTextContent(/Subtotal \(3x\)\s*R\$\s290,00/);
    expect(summary).toHaveTextContent(/Taxa de serviço \(5%\)\s*R\$\s14,50/);
    expect(summary).toHaveTextContent(/Total\s*R\$\s304,50/);
  });

  it("não deixa passar do estoque do setor", () => {
    renderPanel(multi);
    const plus = screen.getByRole("button", { name: "Aumentar VIP" });
    for (let i = 0; i < 7; i++) fireEvent.click(plus);
    expect(within(screen.getByTestId("sector-VIP")).getByText("5")).toBeInTheDocument();
    expect(plus).toBeDisabled();
  });

  it("envia só lote e quantidade de cada setor (sem preço e sem o formato antigo)", async () => {
    const { container } = renderPanel(multi);
    fireEvent.click(screen.getByRole("button", { name: "Aumentar Pista" }));
    fireEvent.click(screen.getByRole("button", { name: "Aumentar Pista" }));
    fireEvent.click(screen.getByRole("button", { name: "Aumentar VIP" }));
    fillBuyer(container, "p");
    fireEvent.click(screen.getByRole("button", { name: /gerar qr code pix/i }));

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    const body = invoke.mock.calls[0][1].body;
    expect(invoke.mock.calls[0][0]).toBe("create-checkout");
    expect(body.items).toEqual([
      { batch_id: "p2", quantity: 2 },
      { batch_id: "v1", quantity: 1 },
    ]);
    expect(body).not.toHaveProperty("batch_id");
    expect(body).not.toHaveProperty("quantity");
    expect(JSON.stringify(body)).not.toMatch(/price|total|amount/);
  });

  it("sem ingresso escolhido: avisa e não chama o backend", async () => {
    const { container } = renderPanel(multi);
    fillBuyer(container, "p");
    fireEvent.click(screen.getByRole("button", { name: /gerar qr code pix/i }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Selecione pelo menos um ingresso." })));
    expect(invoke).not.toHaveBeenCalled();
  });

  it("mostra a mensagem do servidor quando um setor esgota no meio da compra", async () => {
    invoke.mockResolvedValue({
      data: null,
      error: { message: "Edge Function returned a non-2xx status code", context: new Response(JSON.stringify({ error: "Setor VIP: restam apenas 1 ingresso(s) no Lote 1." }), { status: 409 }) },
    });
    const { container } = renderPanel(multi);
    fireEvent.click(screen.getByRole("button", { name: "Aumentar VIP" }));
    fireEvent.click(screen.getByRole("button", { name: "Aumentar VIP" }));
    fillBuyer(container, "p");
    fireEvent.click(screen.getByRole("button", { name: /gerar qr code pix/i }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Setor VIP: restam apenas 1 ingresso(s) no Lote 1." })),
    );
  });

  it("após criar o pedido, o PIX usa o total calculado pelo servidor", async () => {
    invoke.mockImplementation(async (name: string) =>
      name === "create-checkout"
        ? { data: { order: { id: "o1", total_amount: 304.5 }, tickets: [{ qr_code: "TICKET-1" }], transaction_id: "TXN" }, error: null }
        : { data: { error: "fim" }, error: null },
    );
    const { container } = renderPanel(multi);
    fireEvent.click(screen.getByRole("button", { name: "Aumentar Pista" }));
    fireEvent.click(screen.getByRole("button", { name: "Aumentar Pista" }));
    fireEvent.click(screen.getByRole("button", { name: "Aumentar VIP" }));
    fillBuyer(container, "p");
    fireEvent.click(screen.getByRole("button", { name: /gerar qr code pix/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke.mock.calls[1][0]).toBe("create-pix-payment");
    expect(invoke.mock.calls[1][1].body).toMatchObject({ order_id: "o1", amount: 304.5 });
  });

  it("taxa absorvida pelo organizador: total sem taxa", () => {
    renderPanel({ ...multi, feeAbsorbed: true });
    fireEvent.click(screen.getByRole("button", { name: "Aumentar VIP" }));
    const summary = screen.getByTestId("checkout-summary");
    expect(summary).toHaveTextContent(/Taxa de serviço\s*Grátis/);
    expect(summary).toHaveTextContent(/Total\s*R\$\s150,00/);
  });
});

describe("Evento sem setores (retrocompatível)", () => {
  const legacy: Event = { ...base, price: 50, availableTickets: 100, activeBatchId: "b1", activeBatchName: "Lote 1", showRemainingTickets: false };

  it("mantém o lote ativo e o seletor 'Quantidade' de antes", () => {
    renderPanel(legacy);
    expect(screen.queryByTestId("sector-selector")).not.toBeInTheDocument();
    expect(screen.getByText("Lote 1 — Disponível")).toBeInTheDocument();
    expect(screen.getByText("Quantidade")).toBeInTheDocument();
    expect(screen.getByTestId("checkout-summary")).toHaveTextContent(/Subtotal \(1x\)\s*R\$\s50,00/);
  });

  it("envia items e também batch_id + quantity (compatível com o create-checkout antigo)", async () => {
    const { container } = renderPanel(legacy);
    fireEvent.click(screen.getByRole("button", { name: "Aumentar quantidade" }));
    fillBuyer(container, "p");
    fireEvent.click(screen.getByRole("button", { name: /gerar qr code pix/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(invoke.mock.calls[0][1].body).toMatchObject({
      items: [{ batch_id: "b1", quantity: 2 }],
      batch_id: "b1",
      quantity: 2,
    });
  });
});

describe("Checkout multi-setor (drawer no celular)", () => {
  it("botões de 44px por setor e resumo por setor", () => {
    render(
      <MemoryRouter>
        <CheckoutDrawer event={multi} open onOpenChange={() => {}} />
      </MemoryRouter>,
    );
    const dialog = screen.getByRole("dialog");
    const plusVip = within(dialog).getByRole("button", { name: "Aumentar VIP" });
    expect(plusVip).toHaveClass("min-h-[44px]");
    fireEvent.click(plusVip);
    fireEvent.click(within(dialog).getByRole("button", { name: "Aumentar Pista" }));
    expect(within(dialog).getByTestId("checkout-summary")).toHaveTextContent(/Total\s*R\$\s231,00/); // 220 + 11
  });
});
