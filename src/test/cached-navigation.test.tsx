import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockState } from "@/test/supabaseMock";
import { createTestQueryClient, withQueryClient } from "@/test/queryClient";
import { invalidateEventData, queryKeys } from "@/lib/queryClient";
import Index from "@/pages/Index";
import MyTickets from "@/pages/MyTickets";
import EventDetail from "@/pages/EventDetail";
import { Route, Routes } from "react-router-dom";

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
vi.mock("@/components/home/Testimonials", () => ({ Testimonials: () => null }));
vi.mock("@/components/tickets/TicketDetailModal", () => ({ TicketDetailModal: () => null }));
vi.mock("@/components/checkout/CheckoutPanel", () => ({ CheckoutPanel: () => null }));
vi.mock("@/components/checkout/CheckoutDrawer", () => ({ CheckoutDrawer: () => null }));
const auth = vi.hoisted(() => ({ value: { user: { id: "u1", email: "ana@x.com" }, loading: false } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth.value }));

const FUTURE = "2099-12-31";
const event = (id: string, title: string) => ({
  id,
  slug: title.toLowerCase().replace(/\s+/g, "-"),
  title,
  description: "",
  event_date: FUTURE,
  event_time: "22:00:00",
  location: "Foz",
  venue: "Arena",
  cover_image_url: null,
  category: "Shows",
  fee_absorbed: false,
  show_remaining_tickets: false,
  meta_pixel_id: null,
  published: true,
  deleted_at: null,
  ticket_batches: [{ id: `b-${id}`, name: "Lote 1", price: 50, available_quantity: 10, status: "active", is_active: true, sort_order: 0, sector_name: null }],
});

const reads = (table: string) => mock.state.queries.filter((q) => q.table === table && q.op === "select").length;

let client: QueryClient;
const renderPage = (ui: React.ReactElement, path = "/") =>
  render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>, { wrapper: withQueryClient(client) });

beforeEach(() => {
  client = createTestQueryClient();
  mock.state.queries = [];
  mock.state.db = {
    events: [event("e1", "Festa Universitaria"), event("e2", "Show de Verao")],
    tickets: [
      {
        id: "t1", user_id: "u1", qr_code: "TICKET-T1-1-AAAAAAAA", check_in_status: "valid", holder_name: "Ana",
        created_at: "2026-11-01T10:00:00Z", is_complimentary: false, sector_name: null, combo_title: null,
        partner_instructions: null, order: { quantity: 1, total_amount: 52.5, payment_status: "confirmed" },
        event: { id: "e1", title: "Festa Universitaria", description: "", event_date: FUTURE, event_time: "22:00:00", location: "Foz", venue: "Arena", cover_image_url: null, category: "Shows" },
      },
    ],
    ticket_combos: [],
  };
});

describe("Navegação com cache — sem esqueleto ao voltar para uma tela", () => {
  it("Home: 1ª visita mostra o esqueleto; ao voltar, os eventos aparecem na hora e não há nova consulta", async () => {
    const first = renderPage(<Index />);
    expect(screen.getByText("Carregando eventos…")).toBeInTheDocument();
    expect(await screen.findByText("Festa Universitaria")).toBeInTheDocument();
    expect(reads("events")).toBe(1);
    first.unmount(); // navegou para outra tela

    renderPage(<Index />);
    // já no primeiro render: dados do cache, nenhum esqueleto
    expect(screen.getByText("Festa Universitaria")).toBeInTheDocument();
    expect(screen.getByText("Show de Verao")).toBeInTheDocument();
    expect(screen.queryByText("Carregando eventos…")).not.toBeInTheDocument();
    expect(reads("events")).toBe(1); // dentro dos 5 min: não refaz a consulta
  });

  it("Meus Ingressos: ao voltar, mostra os ingressos do cache sem 'Carregando seus ingressos…'", async () => {
    const first = renderPage(<MyTickets />, "/tickets");
    expect(screen.getByText("Carregando seus ingressos…")).toBeInTheDocument();
    expect(await screen.findByText("Festa Universitaria")).toBeInTheDocument();
    first.unmount();

    renderPage(<MyTickets />, "/tickets");
    expect(screen.getByText("Festa Universitaria")).toBeInTheDocument();
    expect(screen.queryByText("Carregando seus ingressos…")).not.toBeInTheDocument();
    expect(reads("tickets")).toBe(1);
  });

  it("Meus Ingressos: o cache é por usuário (outra conta não vê os ingressos da anterior)", async () => {
    const first = renderPage(<MyTickets />, "/tickets");
    expect(await screen.findByText("Festa Universitaria")).toBeInTheDocument();
    first.unmount();

    auth.value = { user: { id: "u2", email: "bia@x.com" }, loading: false };
    try {
      renderPage(<MyTickets />, "/tickets");
      expect(screen.getByText("Carregando seus ingressos…")).toBeInTheDocument();
      expect(await screen.findByText("Nenhum ingresso")).toBeInTheDocument();
      expect(screen.queryByText("Festa Universitaria")).not.toBeInTheDocument();
    } finally {
      auth.value = { user: { id: "u1", email: "ana@x.com" }, loading: false };
    }
  });

  it("Evento: ao voltar para o mesmo evento, a página aparece na hora (sem o esqueleto do evento)", async () => {
    const eventRoute = (
      <Routes>
        <Route path="/event/:slugOrId" element={<EventDetail />} />
      </Routes>
    );
    const first = renderPage(eventRoute, "/event/festa-universitaria");
    expect(screen.getByText("Carregando evento…")).toBeInTheDocument();
    expect((await screen.findAllByRole("heading", { name: "Festa Universitaria" })).length).toBeGreaterThan(0);
    const eventReads = reads("events");
    first.unmount();

    renderPage(eventRoute, "/event/festa-universitaria");
    expect(screen.getAllByRole("heading", { name: "Festa Universitaria" }).length).toBeGreaterThan(0);
    expect(screen.queryByText("Carregando evento…")).not.toBeInTheDocument();
    expect(reads("events")).toBe(eventReads);
    // aberto pelo slug, o mesmo evento também fica no cache pelo id (links antigos /event/<id>)
    expect(client.getQueryData(queryKeys.event("e1"))).toMatchObject({ id: "e1", slug: "festa-universitaria" });
  });

  it("após uma mudança (ex.: evento editado), a Home recarrega em segundo plano sem mostrar o esqueleto", async () => {
    renderPage(<Index />);
    expect(await screen.findByText("Festa Universitaria")).toBeInTheDocument();

    mock.state.db.events = [...mock.state.db.events, event("e3", "Novo Evento")];
    await act(() => invalidateEventData(client));

    expect(screen.queryByText("Carregando eventos…")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Novo Evento")).toBeInTheDocument());
    expect(screen.getByText("Festa Universitaria")).toBeInTheDocument();
    expect(reads("events")).toBe(2);
  });
});
