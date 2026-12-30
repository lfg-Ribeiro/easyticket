import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
const navigate = vi.hoisted(() => vi.fn());
vi.mock("react-router-dom", () => ({ useNavigate: () => navigate }));
vi.mock("@/components/layout/MainLayout", () => ({
  MainLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
// Os formulários têm testes próprios; aqui só interessa se o "Criar Evento" abre o modal
vi.mock("@/components/organizer/CreateEventForm", () => ({
  CreateEventForm: ({ open }: { open: boolean }) => (open ? <div role="dialog">criar evento</div> : null),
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

beforeEach(() => {
  navigate.mockClear();
  mock.state.queries = [];
  mock.state.db = {
    events: [
      {
        id: "e1", organizer_id: "u1", title: "Festa", slug: "festa", event_date: "2026-12-01", event_time: "22:00:00",
        location: "Foz", venue: "Arena", cover_image_url: null, category: "Shows", published: true,
        deleted_at: null, created_at: "2026-11-01T00:00:00Z",
      },
    ],
    event_organizers: [],
    orders: [],
    ticket_batches: [],
    tickets: [],
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ total_revenue: 0, total_fees: 0, total_tickets: 0, total_checkins: 0, total_events: 1 }),
    })),
  );
});

describe("Painel do organizador — Ações Rápidas (celular)", () => {
  it("admin vê as 3 ações em grade de 2 colunas (Criar Evento na linha inteira), só no celular, com alvo de toque ≥ 44px", async () => {
    auth.value = { ...auth.value, canManageEvents: true };
    render(<OrganizerDashboard />);

    const group = await screen.findByRole("group", { name: "Ações rápidas" });
    expect(group).toHaveClass("grid", "grid-cols-2", "gap-2.5", "md:hidden");

    const buttons = within(group).getAllByRole("button");
    expect(buttons.map((b) => b.textContent?.trim())).toEqual([
      "Gestão de Acessos",
      "Scanner",
      "Criar Evento",
    ]);
    // "Gerar Validadores" saiu: criava 10 contas com senha padrão. Validador agora é criado em
    // Gestão de Acessos, com senha forte.
    expect(within(group).queryByRole("button", { name: /gerar validadores/i })).toBeNull();
    expect(within(group).getByRole("button", { name: /criar evento/i })).toHaveClass("col-span-2");
    for (const button of buttons) {
      expect(button).toHaveClass("min-h-[44px]");
      expect(button.querySelector("svg")).not.toBeNull(); // ícone
    }
  });

  it("as ações navegam/abrem o modal certo", async () => {
    auth.value = { ...auth.value, canManageEvents: true };
    render(<OrganizerDashboard />);
    const group = await screen.findByRole("group", { name: "Ações rápidas" });

    fireEvent.click(within(group).getByRole("button", { name: /gestão de acessos/i }));
    expect(navigate).toHaveBeenCalledWith("/admin/usuarios");
    fireEvent.click(within(group).getByRole("button", { name: /scanner/i }));
    expect(navigate).toHaveBeenCalledWith("/organizer/scan");
    fireEvent.click(within(group).getByRole("button", { name: /criar evento/i }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("criar evento");
  });

  it("produtor (somente leitura) não vê nenhuma ação rápida", async () => {
    auth.value = { ...auth.value, canManageEvents: false };
    render(<OrganizerDashboard />);
    await screen.findByText("Painel do Organizador");
    await waitFor(() => expect(mock.state.queries.length).toBeGreaterThan(0));

    expect(screen.queryByRole("group", { name: "Ações rápidas" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /gestão de acessos|gerar validadores|scanner|criar evento/i })).toBeNull();
  });

  it("os antigos FABs flutuantes saíram (não disputam o canto com o WhatsApp)", async () => {
    auth.value = { ...auth.value, canManageEvents: true };
    const { container } = render(<OrganizerDashboard />);
    await screen.findByRole("group", { name: "Ações rápidas" });
    expect(container.querySelector(".fixed")).toBeNull();
  });
});
