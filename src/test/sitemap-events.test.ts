import { describe, expect, it, vi } from "vitest";
import handler, { eventLoc, fetchPublishedEvents, renderSitemap, todayInBrazil } from "../../api/sitemap-events";

const UUID = "11111111-1111-4111-8111-111111111111";

describe("api/sitemap-events", () => {
  it("gera XML válido com /event/<slug> (ou id) e lastmod", () => {
    const xml = renderSitemap([
      { id: UUID, slug: "pul-pari", updated_at: "2026-12-01T10:00:00Z" },
      { id: "22222222-2222-4222-8222-222222222222", slug: null, created_at: "2026-11-20T10:00:00Z" },
      { id: UUID, slug: "pul-pari" }, // repetido
      { id: "x", slug: "<script>" }, // inválido: fica de fora
    ]);
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    const locs = Array.from(doc.getElementsByTagName("loc")).map((n) => n.textContent);
    expect(locs).toEqual([
      "https://www.easyticket.dev.br/event/pul-pari",
      "https://www.easyticket.dev.br/event/22222222-2222-4222-8222-222222222222",
    ]);
    expect(Array.from(doc.getElementsByTagName("lastmod")).map((n) => n.textContent)).toEqual(["2026-12-01", "2026-11-20"]);
  });

  it("sem eventos ainda é um sitemap válido", () => {
    const doc = new DOMParser().parseFromString(renderSitemap([]), "application/xml");
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(doc.getElementsByTagName("url")).toHaveLength(0);
  });

  it("consulta só eventos publicados, não excluídos e futuros", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => [{ id: UUID, slug: "a" }] })) as unknown as typeof fetch;
    const rows = await fetchPublishedEvents({ url: "https://x.supabase.co/", key: "anon" }, fetchImpl, "2026-12-04");
    expect(rows).toEqual([{ id: UUID, slug: "a" }]);
    const url = (fetchImpl as unknown as { mock: { calls: string[][] } }).mock.calls[0][0];
    expect(url).toContain("https://x.supabase.co/rest/v1/events?");
    expect(url).toContain("published=eq.true");
    expect(url).toContain("deleted_at=is.null");
    expect(url).toContain("event_date=gte.2026-12-04");
  });

  it("sem variáveis de ambiente ou com erro: lista vazia (nunca lança)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await fetchPublishedEvents({})).toEqual([]);
    const failing = vi.fn(async () => {
      throw new Error("rede");
    }) as unknown as typeof fetch;
    expect(await fetchPublishedEvents({ url: "https://x", key: "k" }, failing)).toEqual([]);
  });

  it("handler responde XML com cache de CDN", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const headers: Record<string, string> = {};
    let body = "";
    const res = {
      setHeader: (k: string, v: string) => (headers[k] = v),
      status: () => res,
      send: (b: string) => (body = b),
    };
    await handler({}, res);
    expect(headers["Content-Type"]).toBe("application/xml; charset=utf-8");
    expect(headers["Cache-Control"]).toMatch(/s-maxage=3600/);
    expect(body).toContain("<urlset");
  });

  it("utilitários", () => {
    expect(eventLoc({ id: "x", slug: "" })).toBeNull();
    expect(todayInBrazil(new Date("2026-12-05T02:00:00Z"))).toBe("2026-12-04");
  });
});
