import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockState } from "@/test/supabaseMock";
import { createTestQueryClient, withQueryClient } from "@/test/queryClient";
import OrganizerDashboard from "./OrganizerDashboard";

const mock = vi.hoisted(() => ({ state: null as unknown as ReturnType<typeof createMockState> }));
vi.mock("@/integrations/supabase/client", async () => {
  const helpers = await import("@/test/supabaseMock");
  mock.state = helpers.createMockState();
  return { supabase: helpers.createSupabaseMock(mock.state) };
});
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
vi.mock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/components/layout/MainLayout", () => ({
  MainLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
// O formulário real tem testes próprios; aqui ele só "cria" o evento e avisa o painel
vi.mock("@/components/organizer/CreateEventForm", () => ({
  CreateEventForm: ({ open, onEventCreated }: { open: boolean; onEventCreated?: () => void }) =>
    open ? (
      <button type="button" onClick={() => onEventCreated?.()}>
        salvar novo evento
      </button>
    ) : null,
}));
vi.mock("@/components/organizer/EditEventForm", () => ({ EditEventForm: () => null }));

const auth = vi.hoisted(() => ({
  value: {
    user: { id: "u1", email: "admin@x.com" },
    session: { access_token: "token" },
    canManageEvents: true,
    canAccessOrganizer: true,
  },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth.value }));

const SERVER_METRICS = { total_revenue: 700, total_fees: 35, total_tickets: 7, total_checkins: 1, total_events: 1 };
const metricsFetch = vi.fn(async () => ({ ok: true, json: async () => SERVER_METRICS }));

const dbEvent = (id: string, title: string) => ({
  id, organizer_id: "u1", title, slug: id, event_date: "2026-12-01", event_time: "22:00:00", location: "Foz",
  venue: "Arena", cover_image_url: null, category: "Shows", published: true, deleted_at: null, created_at: "2026-11-01T00:00:00Z",
});

let client: QueryClient;
const renderDashboard = () => render(<OrganizerDashboard />, { wrapper: withQueryClient(client) });

beforeEach(() => {
  client = createTestQueryClient();
  metricsFetch.mockClear();
  mock.state.queries = [];
  mock.state.db = {
    events: [dbEvent("e1", "Festa Universitária")],
    event_organizers: [],
    orders: [],
    ticket_batches: [{ id: "b1", event_id: "e1", name: "Lote 1", price: 50, available_quantity: 10, is_active: true, sort_order: 0, sector_name: null }],
    tickets: [],
    event_affiliates: [],
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", metricsFetch);
});

const SKELETONS = [
  "Carregando métricas…",
  "Carregando gráfico de vendas…",
  "Carregando participantes…",
  "Carregando eventos…",
  "Carregando cortesias…",
];

describe("Painel do organizador — cache entre navegações", () => {
  it("ao voltar ao painel, cartões, gráfico e listas aparecem na hora, sem esqueletos nem nova consulta", async () => {
    const first = renderDashboard();
    expect(screen.getByText("Carregando métricas…")).toBeInTheDocument();
    expect(await screen.findByText("Total Bruto")).toBeInTheDocument();
    await waitFor(() => SKELETONS.forEach((label) => expect(screen.queryByText(label)).not.toBeInTheDocument()));
    const firstReads = mock.state.queries.length;
    expect(metricsFetch).toHaveBeenCalledTimes(1);
    first.unmount();

    renderDashboard();
    // primeiro render, direto do cache
    expect(screen.getByText("Total Bruto")).toBeInTheDocument();
    expect(screen.getAllByText("Festa Universitária").length).toBeGreaterThan(0);
    SKELETONS.forEach((label) => expect(screen.queryByText(label)).not.toBeInTheDocument());
    expect(screen.queryByText("Carregando lotes...")).not.toBeInTheDocument();

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(metricsFetch).toHaveBeenCalledTimes(1);
    expect(mock.state.queries.length).toBe(firstReads);
  });

  it("criar evento invalida o painel: a lista recarrega em segundo plano, sem F5 e sem esqueleto", async () => {
    renderDashboard();
    expect(await screen.findByText("Total Bruto")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Carregando eventos…")).not.toBeInTheDocument());

    mock.state.db.events = [dbEvent("e2", "Show de Verão"), ...mock.state.db.events];
    fireEvent.click(screen.getAllByRole("button", { name: /criar evento/i })[0]);
    fireEvent.click(screen.getByRole("button", { name: "salvar novo evento" }));

    expect(screen.queryByText("Carregando métricas…")).not.toBeInTheDocument();
    expect(screen.queryByText("Carregando eventos…")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText("Show de Verão").length).toBeGreaterThan(0));
    expect(metricsFetch).toHaveBeenCalledTimes(2);
  });
});
