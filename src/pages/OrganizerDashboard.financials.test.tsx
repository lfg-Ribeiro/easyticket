import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockState } from "@/test/supabaseMock";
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
vi.mock("@/components/organizer/SalesChart", () => ({ SalesChart: () => null }));
vi.mock("@/components/organizer/ParticipantsTable", () => ({ ParticipantsTable: () => null }));
vi.mock("@/components/organizer/CourtesySection", () => ({ CourtesySection: () => null }));
vi.mock("@/components/organizer/AffiliatesSection", () => ({ AffiliatesSection: () => null }));
vi.mock("@/components/organizer/BatchManager", () => ({ BatchManager: () => null }));

const auth = vi.hoisted(() => ({
  value: {
    user: { id: "u1", email: "produtor@x.com" },
    session: { access_token: "t" },
    canManageEvents: false,
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth.value }));

/** Resposta nova da get-dashboard-metrics (regra oficial calculada no servidor). */
const SERVER = {
  orders: 3,
  tickets: 6,
  tickets_subtotal: 210,
  platform_fees: 16.5,
  total_bruto: 222.5,
  producer_net: 206,
  checkins: 2,
  total_events: 2,
  per_event: {
    a: { orders: 2, tickets: 5, tickets_subtotal: 130, platform_fees: 12.5, total_bruto: 142.5, producer_net: 130, checkins: 2 },
    b: { orders: 1, tickets: 1, tickets_subtotal: 80, platform_fees: 4, total_bruto: 80, producer_net: 76, checkins: 0 },
  },
};

const card = async (label: string) => {
  const matches = await screen.findAllByText(label);
  return matches.map((el) => el.closest("div.rounded-2xl")).find(Boolean) as HTMLElement;
};

beforeEach(() => {
  mock.state.queries = [];
  mock.state.ignoreFilters = false;
  mock.state.db = {
    events: [
      { id: "a", organizer_id: "u1", title: "Festa A", event_date: "2026-12-20", event_time: "22:00:00", location: "Foz", venue: "X", cover_image_url: null, category: "Festa", published: true, deleted_at: null, created_at: "2026-11-02T00:00:00Z" },
      { id: "b", organizer_id: "u1", title: "Show B", event_date: "2026-12-21", event_time: "22:00:00", location: "Foz", venue: "Y", cover_image_url: null, category: "Show", published: true, deleted_at: null, created_at: "2026-11-01T00:00:00Z" },
    ],
    event_organizers: [],
    orders: [],
    tickets: [],
    ticket_batches: [],
  };
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => SERVER })));
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

describe.each([
  ["Produtor", false],
  ["Admin", true],
])("Painel financeiro — visão %s", (_name, canManageEvents) => {
  beforeEach(() => {
    auth.value = { ...auth.value, canManageEvents };
  });

  it("mostra Total Bruto, Taxas do Site e Líquido do Produtor pela regra oficial", async () => {
    render(<OrganizerDashboard />);
    await waitFor(async () => expect(await card("Total Bruto")).toHaveTextContent(/R\$\s*222,50/));
    expect(await card("Taxas do Site")).toHaveTextContent(/R\$\s*16,50/);
    expect(await card("Líquido do Produtor")).toHaveTextContent(/R\$\s*206,00/);
    expect(await card("Ingressos Vendidos")).toHaveTextContent("6");
  });

  it("o filtro de evento atualiza os três valores juntos", async () => {
    render(<OrganizerDashboard />);
    const filter = (await screen.findByLabelText("Evento")) as HTMLSelectElement;
    await waitFor(() => expect(filter.options).toHaveLength(3));

    fireEvent.change(filter, { target: { value: "b" } });
    expect(await card("Total Bruto")).toHaveTextContent(/R\$\s*80,00/);
    expect(await card("Taxas do Site")).toHaveTextContent(/R\$\s*4,00/);
    expect(await card("Líquido do Produtor")).toHaveTextContent(/R\$\s*76,00/);
    expect(await card("Ingressos Vendidos")).toHaveTextContent("1");

    fireEvent.change(filter, { target: { value: "a" } });
    expect(await card("Total Bruto")).toHaveTextContent(/R\$\s*142,50/);
    expect(await card("Check-ins Realizados")).toHaveTextContent("2");

    fireEvent.change(filter, { target: { value: "all" } });
    expect(await card("Total Bruto")).toHaveTextContent(/R\$\s*222,50/);
  });

  it("lista de eventos mostra o líquido de cada evento", async () => {
    render(<OrganizerDashboard />);
    await waitFor(() => expect(screen.getAllByText("líquido")).toHaveLength(2));
    expect(screen.getAllByText("líquido")[1].parentElement).toHaveTextContent(/R\$\s*76,00/);
  });
});
