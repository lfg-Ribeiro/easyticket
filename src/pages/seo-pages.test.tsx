import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalHref, resetHead } from "@/test/seoHead";
import { createMockState } from "@/test/supabaseMock";
import EventDetail from "./EventDetail";
import Events from "./Events";
import PrivacyPolicy from "./PrivacyPolicy";
import TermsOfUse from "./TermsOfUse";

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

const jsonLd = () =>
  Array.from(document.head.querySelectorAll('script[type="application/ld+json"][data-page-jsonld]')).map((s) => JSON.parse(s.textContent!));

const eventRow = {
  id: "11111111-1111-4111-8111-111111111111", slug: "pul-pari", title: "Pul Pari", description: "Festa", event_date: "2099-12-20",
  event_time: "22:00:00", location: "Av. Brasil, 1", venue: "Arena", cover_image_url: "https://cdn.example.com/capa.jpg",
  category: "Festa", fee_absorbed: false, show_remaining_tickets: false, deleted_at: null, published: true,
  ticket_batches: [{ id: "b1", name: "Lote 1", price: 50, available_quantity: 10, status: "active", is_active: true, sort_order: 0, sector_name: "Geral" }],
};

beforeEach(() => {
  resetHead();
  mock.state.db = { events: [eventRow] };
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

describe("SEO por página", () => {
  it("evento: título, og:image do banner e JSON-LD Event com oferta em BRL", async () => {
    render(
      <MemoryRouter initialEntries={["/event/pul-pari?ref=promo"]}>
        <Routes>
          <Route path="/event/:slugOrId" element={<EventDetail />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(document.title).toBe("Pul Pari — Ingressos | EasyTicket"));
    expect(document.head.querySelector('meta[property="og:image"]')?.getAttribute("content")).toBe("https://cdn.example.com/capa.jpg");
    expect(canonicalHref()).toBe(`https://www.easyticket.dev.br/event/pul-pari`);
    const [ld] = jsonLd();
    expect(ld).toMatchObject({
      "@type": "Event",
      name: "Pul Pari",
      startDate: "2099-12-20T22:00:00-03:00",
      image: ["https://cdn.example.com/capa.jpg"],
      offers: { priceCurrency: "BRL", price: "50.00", availability: "https://schema.org/InStock" },
    });
  });

  it("/eventos: título, canonical e ItemList dos eventos", async () => {
    render(
      <MemoryRouter initialEntries={["/eventos"]}>
        <Events />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Todos os eventos" })).toBeInTheDocument();
    await waitFor(() => expect(jsonLd()).toHaveLength(1));
    expect(document.title).toBe("Todos os eventos | EasyTicket");
    expect(canonicalHref()).toBe(`https://www.easyticket.dev.br/eventos`);
    expect(jsonLd()[0]).toMatchObject({ "@type": "ItemList", itemListElement: [{ position: 1, name: "Pul Pari" }] });
  });

  it.each([
    ["/termos", TermsOfUse, "Termos de Uso | EasyTicket"],
    ["/privacidade", PrivacyPolicy, "Política de Privacidade | EasyTicket"],
  ])("%s tem título, descrição e canonical", (route, Page, title) => {
    render(
      <MemoryRouter initialEntries={[route]}>
        <Page />
      </MemoryRouter>,
    );
    expect(document.title).toBe(title);
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")).toMatch(/EasyTicket/);
    expect(canonicalHref()).toBe(`https://www.easyticket.dev.br${route}`);
  });
});
