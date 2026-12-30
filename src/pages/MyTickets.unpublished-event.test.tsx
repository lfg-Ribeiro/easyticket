import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockState } from "@/test/supabaseMock";
import MyTickets from "./MyTickets";

const mock = vi.hoisted(() => ({ state: null as unknown as ReturnType<typeof createMockState> }));
vi.mock("@/integrations/supabase/client", async () => {
  const helpers = await import("@/test/supabaseMock");
  mock.state = helpers.createMockState();
  return { supabase: helpers.createSupabaseMock(mock.state) };
});
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
const authValue = vi.hoisted(() => ({ user: { id: "u1", email: "comprador@x.com" }, loading: false }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => authValue }));
vi.mock("@/components/layout/MainLayout", () => ({
  MainLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));

const GENERIC_IMAGE = "https://images.unsplash.com/photo-1459749411175-04bf5292ceea";

// O RLS de events só libera eventos publicados: para um evento despublicado/excluído o join volta nulo
const ticket = (id: string, eventId: string, event: unknown) => ({
  id, event_id: eventId, user_id: "u1", qr_code: `TICKET-${id}-1-AAAAAAAA`, check_in_status: "valid",
  holder_name: "Comprador", created_at: "2026-12-20T10:00:00Z", is_complimentary: false,
  order: { quantity: 2, total_amount: 105, payment_status: "confirmed" }, event,
});

const OFF_EVENT = {
  id: "ev-off", title: "O Retorno do Bega", description: "Festa", event_date: "2027-01-09", event_time: "22:00:00",
  event_end_time: null, location: "Foz do Iguaçu", venue: "Bantle Eventos", cover_image_url: "https://cdn.example.com/bega.jpg",
  category: "Festas", slug: "o_retorno_do_bega", published: false, deleted_at: null,
};
const PUBLISHED_EVENT = {
  id: "ev-on", title: "Show Publicado", description: "", event_date: "2027-02-01", event_time: "21:00:00",
  location: "Foz do Iguaçu", venue: "Arena", cover_image_url: "https://cdn.example.com/show.jpg", category: "Shows",
};

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  mock.state.queries = [];
  mock.state.db = { tickets: [ticket("OFF00001", "ev-off", null), ticket("ON000001", "ev-on", PUBLISHED_EVENT)] };
  mock.state.rpc = vi.fn(async (name: string) =>
    name === "get_my_ticket_events" ? { data: [OFF_EVENT, { ...PUBLISHED_EVENT, published: true, deleted_at: null }], error: null } : { data: null, error: null },
  );
});

describe("Meus Ingressos — evento despublicado ou encerrado", () => {
  it("quem já comprou vê título, data, horário, local e capa do evento despublicado", async () => {
    render(<MyTickets />);
    const card = (await screen.findByText("O Retorno do Bega")).closest("article") as HTMLElement;
    expect(within(card).getByText(/sáb\., 9 de jan\./)).toBeInTheDocument();
    expect(within(card).getByText("22:00:00")).toBeInTheDocument();
    expect(within(card).getByText("Bantle Eventos")).toBeInTheDocument();
    expect(within(card).getByRole("img")).toHaveAttribute("src", "https://cdn.example.com/bega.jpg");
    expect(within(card).queryByText("Data a definir")).not.toBeInTheDocument();
    expect(mock.state.rpc).toHaveBeenCalledWith("get_my_ticket_events", undefined);
  });

  it("evento publicado continua igual", async () => {
    render(<MyTickets />);
    const card = (await screen.findByText("Show Publicado")).closest("article") as HTMLElement;
    expect(within(card).getByText("Arena")).toBeInTheDocument();
  });

  it("a consulta dos ingressos traz o event_id (para casar com os dados do evento)", async () => {
    render(<MyTickets />);
    await screen.findByText("O Retorno do Bega");
    expect(mock.state.queries.find((q) => q.table === "tickets")?.columns).toContain("event_id");
  });

  it("se a função ainda não existir no banco, a carteira segue com o join de sempre (sem quebrar)", async () => {
    mock.state.rpc = vi.fn(async () => ({ data: null, error: { code: "PGRST202", message: "not found" } }));
    render(<MyTickets />);
    expect(await screen.findByText("Show Publicado")).toBeInTheDocument();
    // o ingresso do evento despublicado não some: aparece como antes (sem dados), não vira "Nenhum ingresso"
    expect(screen.getAllByRole("article")).toHaveLength(2);
    const images = Array.from(document.querySelectorAll("article img"));
    expect(images.some((img) => img.getAttribute("src")?.startsWith(GENERIC_IMAGE))).toBe(true);
  });
});
