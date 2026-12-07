import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getStoredReferral } from "@/lib/referral";
import { canonicalHref, resetHead } from "@/test/seoHead";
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
vi.mock("@/components/checkout/CheckoutPanel", () => ({ CheckoutPanel: () => null }));
vi.mock("@/components/checkout/CheckoutDrawer", () => ({ CheckoutDrawer: () => null }));

const UUID = "123e4567-e89b-12d3-a456-426614174000";
const origin = "https://www.easyticket.dev.br"; // links públicos: sempre o domínio oficial

const eventRow = (overrides: Record<string, unknown> = {}) => ({
  id: UUID, slug: "pul_pari_ursanos", title: "Pul Pari Ursanos", description: "Descrição", event_date: "2026-12-01",
  event_time: "22:00:00", location: "Foz do Iguaçu", venue: "Arena Iguaçu", cover_image_url: "https://cdn.example.com/capa.jpg",
  category: "Festa Universitária", fee_absorbed: false, show_remaining_tickets: false, deleted_at: null,
  ticket_batches: [{ id: "b1", name: "Lote 1", price: 50, available_quantity: 10, status: "active", is_active: true, sort_order: 0 }],
  ...overrides,
});

function Where() {
  const { pathname, search, hash } = useLocation();
  return <div data-testid="where">{`${pathname}${search}${hash}`}</div>;
}

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/event/:slugOrId"
          element={
            <>
              <EventDetail />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

const eventQueries = () => mock.state.queries.filter((q) => q.table === "events" && q.op === "select");
const where = () => screen.getByTestId("where").textContent;

beforeEach(() => {
  resetHead();
  localStorage.clear();
  mock.state.queries = [];
  mock.state.db = { events: [eventRow()] };
});

describe("EventDetail — links por slug e por UUID", () => {
  it("/event/<slug> carrega o evento buscando pelo slug (e não muda a URL)", async () => {
    renderAt("/event/pul_pari_ursanos");
    expect((await screen.findAllByText("Pul Pari Ursanos")).length).toBeGreaterThan(0);

    expect(eventQueries()[0].filters).toContainEqual(["slug", "pul_pari_ursanos"]);
    expect(where()).toBe("/event/pul_pari_ursanos");
    expect(eventQueries()).toHaveLength(1);
  });

  it("/event/<uuid> (link antigo) continua funcionando, buscando pelo id", async () => {
    renderAt(`/event/${UUID}`);
    expect((await screen.findAllByText("Pul Pari Ursanos")).length).toBeGreaterThan(0);
    expect(eventQueries()[0].filters).toContainEqual(["id", UUID]);
  });

  it("UUID de evento com slug: troca a URL pelo slug (replace), preservando ?ref= e #âncora, sem buscar de novo", async () => {
    renderAt(`/event/${UUID}?ref=atletica_engenharia#comprar`);
    await waitFor(() => expect(where()).toBe("/event/pul_pari_ursanos?ref=atletica_engenharia#comprar"));
    expect((await screen.findAllByText("Pul Pari Ursanos")).length).toBeGreaterThan(0);
    // a troca de URL não refaz a busca (nem mostra o esqueleto de novo)
    expect(eventQueries()).toHaveLength(1);
    expect(screen.queryByRole("status", { name: "" })).toBeNull();
  });

  it("slug com maiúsculas é encontrado e normalizado para o slug canônico", async () => {
    renderAt("/event/PUL_Pari_Ursanos?x=1");
    await waitFor(() => expect(where()).toBe("/event/pul_pari_ursanos?x=1"));
    expect(eventQueries()[0].filters).toContainEqual(["slug", "pul_pari_ursanos"]);
  });

  it("evento sem slug aberto pelo UUID: sem redirecionamento", async () => {
    mock.state.db = { events: [eventRow({ slug: null })] };
    renderAt(`/event/${UUID}?ref=abc`);
    await screen.findAllByText("Pul Pari Ursanos");
    expect(where()).toBe(`/event/${UUID}?ref=abc`);
  });

  it("slug inexistente: página de evento não encontrado, com noindex", async () => {
    renderAt("/event/nao_existe");
    await waitFor(() => expect(document.title).toBe("Evento não encontrado | EasyTicket"));
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, nofollow");
  });

  it("a indicação (?ref=) é guardada pelo id real do evento — o mesmo que o checkout lê — mesmo via slug", async () => {
    renderAt("/event/pul_pari_ursanos?ref=Atlética Engenharia");
    await screen.findAllByText("Pul Pari Ursanos");
    await waitFor(() => expect(getStoredReferral(UUID)).toBe("atletica_engenharia"));
  });

  it("canonical, og:url e botão de compartilhar usam o link limpo com slug (sem ?ref=)", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
    renderAt(`/event/${UUID}?ref=atletica&utm_source=ig`);
    await waitFor(() => expect(canonicalHref()).toBe(`${origin}/event/pul_pari_ursanos`));
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute("content")).toBe(`${origin}/event/pul_pari_ursanos`);

    fireEvent.click(await screen.findByRole("button", { name: "Compartilhar evento" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${origin}/event/pul_pari_ursanos`));
  });
});
