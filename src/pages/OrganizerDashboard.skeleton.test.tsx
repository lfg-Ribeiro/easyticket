import { render, screen, waitFor } from "@testing-library/react";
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
const auth = vi.hoisted(() => ({
  value: { user: { id: "u1", email: "produtor@x.com" }, session: { access_token: "t" }, canManageEvents: false, canAccessOrganizer: true },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth.value }));

let releaseMetrics: (value: unknown) => void = () => {};

beforeEach(() => {
  mock.state.queries = [];
  mock.state.db = {
    events: [
      {
        id: "e1", organizer_id: "u1", title: "Festa Universitária", event_date: "2026-12-01", event_time: "22:00:00", location: "Foz",
        venue: "Arena", cover_image_url: null, category: "Shows", published: true, deleted_at: null, created_at: "2026-11-01T00:00:00Z",
      },
    ],
    event_organizers: [],
    orders: [],
    ticket_batches: [],
    tickets: [
      {
        id: "c1", event_id: "e1", order_id: null, guest_name: "Ana Cortesia", guest_email: "ana@x.com", guest_cpf: "52998224725",
        qr_code: "TICKET-C1", check_in_status: "valid", is_complimentary: true, courtesy_type: "organizer", created_at: "2026-11-18T10:00:00Z",
      },
    ],
  };
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  // as métricas demoram: o painel fica em "carregando" até o teste liberar
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise((resolve) => {
          releaseMetrics = () => resolve({ ok: true, json: async () => ({ total_revenue: 0, total_fees: 0, total_tickets: 0, total_checkins: 0, total_events: 1 }) });
        }),
    ),
  );
});

describe("Painel do organizador — Cortesias durante o carregamento", () => {
  it("mostra o esqueleto da tabela (sem piscar 'Nenhuma cortesia') e depois as cortesias", async () => {
    render(<OrganizerDashboard />);

    // enquanto o painel carrega, a seção Cortesias já está lá, com esqueleto
    const heading = await screen.findByRole("heading", { name: "Cortesias" });
    const section = heading.closest("section") as HTMLElement;
    await waitFor(() => expect(section.textContent).toContain("Carregando cortesias…"));
    expect(section.textContent).not.toContain("Nenhuma cortesia emitida ainda");
    expect(section.textContent).not.toContain("Ana Cortesia");

    releaseMetrics(undefined);
    await waitFor(() => expect(section.textContent).toContain("Ana Cortesia"));
    expect(section.textContent).not.toContain("Carregando cortesias…");
    expect(section.textContent).not.toContain("Nenhuma cortesia emitida ainda");
  });
});
