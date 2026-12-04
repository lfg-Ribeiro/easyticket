import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockState } from "@/test/supabaseMock";
import EventDetail from "./EventDetail";

const mock = vi.hoisted(() => ({ state: null as unknown as ReturnType<typeof createMockState> }));
vi.mock("@/integrations/supabase/client", async () => {
  const helpers = await import("@/test/supabaseMock");
  mock.state = helpers.createMockState();
  return { supabase: helpers.createSupabaseMock(mock.state) };
});
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
vi.mock("@/components/layout/MainLayout", () => ({
  MainLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/checkout/CheckoutPanel", () => ({ CheckoutPanel: () => <div>painel-desktop</div> }));

const eventRow = (batches: Record<string, unknown>[]) => ({
  id: "e1", title: "Festival", description: "", event_date: "2026-12-20", event_time: "22:00:00",
  location: "Foz do Iguaçu", venue: "Arena", cover_image_url: null, category: "Festival",
  fee_absorbed: false, show_remaining_tickets: false, deleted_at: null, ticket_batches: batches,
});
const batch = (o: Record<string, unknown>) => ({
  name: "Lote 1", price: 50, available_quantity: 10, status: "active", is_active: false, sort_order: 0, sector_name: "Geral", ...o,
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/event/e1"]}>
      <Routes>
        <Route path="/event/:id" element={<EventDetail />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("EventDetail — setores simultâneos", () => {
  it("lista o lote atual de cada setor e 'a partir de' usa o menor preço à venda", async () => {
    mock.state.db = {
      events: [
        eventRow([
          batch({ id: "p1", name: "Lote 1", price: 60, available_quantity: 0, sector_name: "Pista", status: "sold_out" }),
          batch({ id: "p2", name: "Lote 2", price: 80, sort_order: 1, sector_name: "Pista", is_active: true }),
          batch({ id: "v1", name: "Lote 1", price: 180, sort_order: 2, sector_name: "VIP", is_active: true }),
          batch({ id: "c1", name: "Lote 1", price: 30, available_quantity: 0, sort_order: 3, sector_name: "Camarote" }),
        ]),
      ],
    };
    renderPage();
    const pista = (await screen.findAllByTestId("sector-offer-Pista"))[0];
    expect(pista).toHaveTextContent("Lote 2");
    expect(pista).toHaveTextContent(/R\$\s80,00/);
    expect(screen.getAllByTestId("sector-offer-VIP")[0]).toHaveTextContent(/R\$\s180,00/);
    expect(screen.getAllByTestId("sector-offer-Camarote")[0]).toHaveTextContent("Esgotado");

    const bar = screen.getByRole("region", { name: "Comprar ingresso" });
    // Camarote (R$ 30) esgotado e Pista Lote 1 vendido: "a partir de" R$ 80
    expect(bar).toHaveTextContent("2 setores • A partir de");
    expect(bar).toHaveTextContent(/R\$\s80,00/);
    expect(within(bar).getByRole("button", { name: "Comprar ingresso" })).toBeEnabled();
  });

  it("evento antigo (só 'Geral') continua sem lista de setores", async () => {
    mock.state.db = { events: [eventRow([batch({ id: "b1", is_active: true })])] };
    renderPage();
    const bar = await screen.findByRole("region", { name: "Comprar ingresso" });
    expect(bar).toHaveTextContent("Lote 1 • A partir de");
    expect(screen.queryByTestId("sector-offer-Geral")).not.toBeInTheDocument();
  });

  it("todos os setores esgotados: CTA 'Esgotado'", async () => {
    mock.state.db = {
      events: [
        eventRow([
          batch({ id: "p1", available_quantity: 0, sector_name: "Pista" }),
          batch({ id: "v1", available_quantity: 0, sector_name: "VIP", sort_order: 1 }),
        ]),
      ],
    };
    renderPage();
    const bar = await screen.findByRole("region", { name: "Comprar ingresso" });
    expect(within(bar).getByRole("button", { name: "Esgotado" })).toBeDisabled();
  });

  it("combos em destaque; 'a partir de' continua pelo lote mais barato à venda", async () => {
    mock.state.db = {
      events: [eventRow([batch({ id: "p1", price: 80, sector_name: "Pista", is_active: true })])],
      ticket_combos: [
        { id: "c1", event_id: "e1", title: "Combo Esquenta + Festa", description: "Dois rolês", price: 40, available_quantity: 5,
          primary_sector_name: "Pista", auto_generate_partner_ticket: true, is_active: true,
          partner_event: { id: "x", title: "Festa Principal", event_date: "2026-12-27" },
          partner_batch: { name: "Lote 1", sector_name: "VIP", available_quantity: 9 } },
        { id: "c2", event_id: "e1", title: "Combo Inativo", price: 1, available_quantity: 5, is_active: false },
      ],
    };
    renderPage();
    const combo = (await screen.findAllByTestId("combo-offer-c1"))[0];
    expect(combo).toHaveTextContent("Combo Esquenta + Festa");
    expect(combo).toHaveTextContent("Inclui: 1 ingresso Pista neste evento + 1 ingresso VIP para Festa Principal (27/12)");
    expect(combo).toHaveTextContent(/R\$\s40,00/);
    expect(screen.queryByTestId("combo-offer-c2")).not.toBeInTheDocument();
    const bar = screen.getByRole("region", { name: "Comprar ingresso" });
    expect(bar).toHaveTextContent(/R\$\s80,00/); // combo mais barato não muda o "a partir de"
    expect(bar).toHaveTextContent("1 setor + 1 combo");
  });

  it("setores esgotados mas combo à venda: a compra continua aberta", async () => {
    mock.state.db = {
      events: [eventRow([batch({ id: "p1", available_quantity: 0, sector_name: "Pista" })])],
      ticket_combos: [
        { id: "c1", event_id: "e1", title: "Combo Bar", price: 70, available_quantity: 5, is_active: true,
          auto_generate_partner_ticket: false, partner_instructions: "No bar" },
      ],
    };
    renderPage();
    const bar = await screen.findByRole("region", { name: "Comprar ingresso" });
    await waitFor(() => expect(within(bar).getByRole("button", { name: "Comprar ingresso" })).toBeEnabled());
    expect(bar).toHaveTextContent("1 combo");
    expect(bar).toHaveTextContent(/R\$\s70,00/);
  });
});
