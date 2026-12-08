import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockState } from "@/test/supabaseMock";
import { createTestQueryClient, withQueryClient } from "@/test/queryClient";
import { queryKeys } from "@/lib/queryClient";
import { BatchManager } from "@/components/organizer/BatchManager";
import { CourtesySection } from "@/components/organizer/CourtesySection";
import MyTickets from "@/pages/MyTickets";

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
// Modais reduzidos ao callback que interessa aqui (os fluxos completos têm testes próprios)
vi.mock("@/components/tickets/TicketDetailModal", () => ({
  TicketDetailModal: ({ onTransferred }: { onTransferred?: () => void }) => (
    <button type="button" onClick={() => onTransferred?.()}>
      concluir transferência
    </button>
  ),
}));
vi.mock("@/components/organizer/IssueCourtesyModal", () => ({
  IssueCourtesyModal: ({ onIssued }: { onIssued?: () => void }) => (
    <button type="button" onClick={() => onIssued?.()}>
      concluir emissão
    </button>
  ),
}));
const auth = vi.hoisted(() => ({
  value: { user: { id: "u1", email: "ana@x.com" }, loading: false, canAccessOrganizer: true },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth.value }));

const reads = (table: string) => mock.state.queries.filter((q) => q.table === table && q.op === "select").length;

let client: QueryClient;
const renderWithCache = (ui: React.ReactElement) =>
  render(<MemoryRouter>{ui}</MemoryRouter>, { wrapper: withQueryClient(client) });

const ticketRow = (id: string, title: string) => ({
  id, user_id: "u1", qr_code: `TICKET-${id}-1-AAAAAAAA`, check_in_status: "valid", holder_name: "Ana",
  created_at: "2026-11-01T10:00:00Z", is_complimentary: false, sector_name: null, combo_title: null, partner_instructions: null,
  order: { quantity: 1, total_amount: 52.5, payment_status: "confirmed" },
  event: { id: "e1", title, description: "", event_date: "2099-12-31", event_time: "22:00:00", location: "Foz", venue: "Arena", cover_image_url: null, category: "Shows" },
});

beforeEach(() => {
  client = createTestQueryClient();
  mock.state.queries = [];
  mock.state.db = {};
});

describe("Mutações atualizam a tela sem recarregar o navegador", () => {
  it("ativar lote: a lista de lotes troca na hora e vitrine/página do evento/painel são invalidadas", async () => {
    mock.state.db.ticket_batches = [
      { id: "b1", event_id: "e1", name: "Lote 1", price: 50, available_quantity: 0, is_active: true, sort_order: 0, sector_name: null },
      { id: "b2", event_id: "e1", name: "Lote 2", price: 60, available_quantity: 10, is_active: false, sort_order: 1, sector_name: null },
    ];
    // a RPC ativa o lote no banco (e desativa os outros do mesmo setor)
    mock.state.rpc = vi.fn(async (_name: string, args?: Record<string, unknown>) => {
      mock.state.db.ticket_batches = mock.state.db.ticket_batches.map((b) => ({ ...b, is_active: b.id === args?.p_batch_id }));
      return { data: { success: true }, error: null };
    });
    client.setQueryData(queryKeys.publicEvents, { events: [], categories: ["Todos"] });
    client.setQueryData(queryKeys.event("festa"), null);

    renderWithCache(<BatchManager eventId="e1" />);
    const lote2 = await screen.findByRole("switch", { name: "Ativar lote Lote 2" });
    fireEvent.click(lote2);

    await waitFor(() => expect(mock.state.rpc).toHaveBeenCalledWith("activate_batch", { p_batch_id: "b2" }));
    await waitFor(() => expect(client.getQueryState(queryKeys.publicEvents)?.isInvalidated).toBe(true));
    expect(client.getQueryState(queryKeys.event("festa"))?.isInvalidated).toBe(true);
    await waitFor(() => expect(screen.getByRole("switch", { name: "Ativar lote Lote 2" })).toBeChecked());
    expect(screen.getByRole("switch", { name: "Ativar lote Lote 1" })).not.toBeChecked();
    expect(screen.queryByText("Carregando lotes...")).not.toBeInTheDocument();
  });

  it("transferir ingresso: 'Meus Ingressos' recarrega e o ingresso transferido some", async () => {
    mock.state.db.tickets = [ticketRow("t1", "Festa Universitaria"), ticketRow("t2", "Show de Verao")];
    renderWithCache(<MyTickets />);
    expect(await screen.findByText("Show de Verao")).toBeInTheDocument();
    expect(reads("tickets")).toBe(1);

    mock.state.db.tickets = [ticketRow("t1", "Festa Universitaria")]; // t2 foi para outra conta
    fireEvent.click(screen.getByRole("button", { name: "concluir transferência" }));

    await waitFor(() => expect(screen.queryByText("Show de Verao")).not.toBeInTheDocument());
    expect(screen.getByText("Festa Universitaria")).toBeInTheDocument();
    expect(screen.queryByText("Carregando seus ingressos…")).not.toBeInTheDocument();
    expect(reads("tickets")).toBe(2);
  });

  it("emitir e revogar cortesia: a lista do produtor atualiza sem F5", async () => {
    const courtesy = (id: string, name: string) => ({
      id, event_id: "e1", qr_code: `TICKET-${id}-1-AAAAAAAA`, guest_name: name, guest_email: `${id}@x.com`,
      guest_cpf: "52998224725", check_in_status: "valid", courtesy_type: "organizer", is_complimentary: true,
      created_at: "2026-11-18T10:00:00Z",
    });
    mock.state.db.tickets = [courtesy("c1", "Ana Cortesia")];
    renderWithCache(<CourtesySection events={[{ id: "e1", title: "Festa" }]} />);
    expect(await screen.findByText("Ana Cortesia")).toBeInTheDocument();

    // emissão
    mock.state.db.tickets = [courtesy("c2", "Bruno Cortesia"), courtesy("c1", "Ana Cortesia")];
    fireEvent.click(screen.getByRole("button", { name: "concluir emissão" }));
    expect(await screen.findByText("Bruno Cortesia")).toBeInTheDocument();
    expect(screen.queryByText("Carregando cortesias…")).not.toBeInTheDocument();

    // revogação
    fireEvent.click(screen.getAllByRole("button", { name: /revogar/i })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Revogar" }));
    await waitFor(() => expect(screen.queryByText("Bruno Cortesia")).not.toBeInTheDocument());
    expect(screen.getByText("Ana Cortesia")).toBeInTheDocument();
  });
});
