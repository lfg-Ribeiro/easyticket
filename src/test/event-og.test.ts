import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler, {
  absoluteHttpUrl,
  buildOgMeta,
  escapeHtml,
  fetchEventForOg,
  formatEventDate,
  getSiteOrigin,
  normalizeRefParam,
  normalizeSlugParam,
  renderOgHtml,
  startingPrice,
  type OgEvent,
} from "../../api/event-og";

const ORIGIN = "https://www.easyticket.dev.br";
const UUID = "123e4567-e89b-12d3-a456-426614174000";

const event: OgEvent = {
  id: UUID,
  slug: "pul_pari_ursanos",
  title: "Pul Pari Ursanos",
  description: "A maior calourada do ano!",
  event_date: "2026-12-01",
  venue: "Arena Iguaçu",
  location: "Foz do Iguaçu",
  cover_image_url: "https://cdn.example.com/capa.jpg",
  ticket_batches: [
    { price: 80, is_active: false, status: "upcoming", available_quantity: 50 },
    { price: 50, is_active: true, status: "active", available_quantity: 10 },
    { price: 30, is_active: true, status: "active", available_quantity: 0 }, // esgotado: não conta
  ],
};

describe("utilitários", () => {
  it("escapeHtml neutraliza HTML e aspas", () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'a'`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;a&#39;",
    );
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(42)).toBe("42");
  });

  it("normalizeSlugParam aceita só UUID/slug válido (nada vai ao banco sem validar)", () => {
    expect(normalizeSlugParam("pul_pari_ursanos")).toBe("pul_pari_ursanos");
    expect(normalizeSlugParam("PUL_Pari")).toBe("pul_pari");
    expect(normalizeSlugParam(UUID.toUpperCase())).toBe(UUID);
    expect(normalizeSlugParam(["a_b", "c"])).toBe("a_b");
    for (const bad of ["", "a b", "x&select=*", "a/b", "a,b", "abc)or(id.neq.0", "%", "_abc", "a".repeat(81), undefined, 5, null]) {
      expect(normalizeSlugParam(bad)).toBeNull();
    }
  });

  it("normalizeRefParam", () => {
    expect(normalizeRefParam("Atletica_Eng")).toBe("atletica_eng");
    expect(normalizeRefParam("a b")).toBeNull();
    expect(normalizeRefParam("<x>")).toBeNull();
    expect(normalizeRefParam(undefined)).toBeNull();
  });

  it("getSiteOrigin: produção (apex ou www) -> www; preview -> o próprio host", () => {
    expect(getSiteOrigin("easyticket.dev.br")).toBe(ORIGIN);
    expect(getSiteOrigin("www.easyticket.dev.br")).toBe(ORIGIN);
    expect(getSiteOrigin("www.easyticket.dev.br:443")).toBe(ORIGIN);
    expect(getSiteOrigin("preview-abc.vercel.app")).toBe("https://preview-abc.vercel.app");
    expect(getSiteOrigin(undefined)).toBe(ORIGIN);
    expect(getSiteOrigin("evil.com/\"><script>")).toBe(ORIGIN);
  });

  it("absoluteHttpUrl só aceita http(s)", () => {
    expect(absoluteHttpUrl("https://cdn.example.com/a.jpg", ORIGIN)).toBe("https://cdn.example.com/a.jpg");
    expect(absoluteHttpUrl("/capa.png", ORIGIN)).toBe(`${ORIGIN}/capa.png`);
    expect(absoluteHttpUrl("javascript:alert(1)", ORIGIN)).toBeNull();
    expect(absoluteHttpUrl("data:image/svg+xml;base64,AAA", ORIGIN)).toBeNull();
    expect(absoluteHttpUrl("", ORIGIN)).toBeNull();
    expect(absoluteHttpUrl(null, ORIGIN)).toBeNull();
  });

  it("formatEventDate não desloca o dia por fuso", () => {
    expect(formatEventDate("2026-12-01")).toBe("1 de dezembro de 2026");
    expect(formatEventDate("2026-11-21T00:00:00+00:00")).toBe("21 de novembro de 2026");
    expect(formatEventDate("lixo")).toBe("");
    expect(formatEventDate(null)).toBe("");
  });

  it("startingPrice: menor preço dos lotes ativos com estoque", () => {
    expect(startingPrice(event.ticket_batches)).toBe(50);
    expect(startingPrice([{ price: 80, is_active: false, available_quantity: 5 }, { price: 60, is_active: false, available_quantity: 5 }])).toBe(60);
    expect(startingPrice([{ price: 10, is_active: true, available_quantity: 0 }])).toBeNull();
    expect(startingPrice([])).toBeNull();
    expect(startingPrice(null)).toBeNull();
    expect(startingPrice([{ price: "0", is_active: true, available_quantity: 3 }])).toBe(0);
  });
});

describe("buildOgMeta / renderOgHtml", () => {
  const meta = buildOgMeta(event, { origin: ORIGIN, param: "pul_pari_ursanos", ref: "atletica_eng" });
  const html = renderOgHtml(meta);

  it("título, descrição (data, local e preço), imagem e URLs do evento", () => {
    expect(meta.title).toBe("Pul Pari Ursanos — Ingressos | EasyTicket");
    expect(meta.description).toMatch(
      /^Garanta seu ingresso para Pul Pari Ursanos em 1 de dezembro de 2026 no Arena Iguaçu, Foz do Iguaçu\. Ingressos a partir de R\$\s50,00\. Compra rápida e segura no EasyTicket\.$/,
    );
    expect(meta.image).toBe("https://cdn.example.com/capa.jpg");
    expect(meta.canonicalUrl).toBe(`${ORIGIN}/event/pul_pari_ursanos`);
    expect(meta.redirectUrl).toBe(`${ORIGIN}/event/pul_pari_ursanos?ref=atletica_eng`);
  });

  it("HTML completo: title, description, Open Graph, Twitter Card e refresh", () => {
    expect(html).toContain("<title>Pul Pari Ursanos — Ingressos | EasyTicket</title>");
    expect(html).toContain('<meta name="description" content="Garanta seu ingresso para Pul Pari Ursanos');
    expect(html).toContain('<meta property="og:type" content="website" />');
    expect(html).toContain('<meta property="og:site_name" content="EasyTicket" />');
    expect(html).toContain('<meta property="og:locale" content="pt_BR" />');
    expect(html).toContain('<meta property="og:title" content="Pul Pari Ursanos — Ingressos | EasyTicket" />');
    expect(html).toContain('<meta property="og:image" content="https://cdn.example.com/capa.jpg" />');
    expect(html).toContain(`<meta property="og:url" content="${ORIGIN}/event/pul_pari_ursanos" />`);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain('<meta name="twitter:image" content="https://cdn.example.com/capa.jpg" />');
    expect(html).toContain(`<meta http-equiv="refresh" content="0;url=${ORIGIN}/event/pul_pari_ursanos?ref=atletica_eng" />`);
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/event/pul_pari_ursanos" />`);
    expect(html).toContain("<!doctype html>");
    // capa do evento: não declara as dimensões do og-image padrão
    expect(html).not.toContain("og:image:width");
  });

  it("sem capa usa o og-image padrão (com 1200x630)", () => {
    const noCover = renderOgHtml(buildOgMeta({ ...event, cover_image_url: null }, { origin: ORIGIN, param: "x", ref: null }));
    expect(noCover).toContain(`<meta property="og:image" content="${ORIGIN}/og-image.png" />`);
    expect(noCover).toContain('<meta property="og:image:width" content="1200" />');
    expect(noCover).toContain('<meta property="og:image:height" content="630" />');
  });

  it("evento sem slug usa o id no endereço; sem ref, o refresh não leva parâmetros", () => {
    const m = buildOgMeta({ ...event, slug: null }, { origin: ORIGIN, param: UUID, ref: null });
    expect(m.canonicalUrl).toBe(`${ORIGIN}/event/${UUID}`);
    expect(m.redirectUrl).toBe(`${ORIGIN}/event/${UUID}`);
  });

  it("evento gratuito/sem lotes não cita preço", () => {
    const m = buildOgMeta({ ...event, ticket_batches: [] }, { origin: ORIGIN, param: "x", ref: null });
    expect(m.description).not.toMatch(/a partir de/);
  });

  it("XSS: título, local e URL de imagem hostis são escapados e nunca viram HTML", () => {
    const hostile = buildOgMeta(
      {
        ...event,
        title: `</title><script>alert("xss")</script>`,
        venue: `"><img src=x onerror=alert(1)>`,
        location: `' onload='alert(1)`,
        description: `<svg onload=alert(1)>`,
        cover_image_url: `https://cdn.example.com/a.jpg?x="><script>alert(2)</script>`,
      },
      { origin: ORIGIN, param: "x", ref: null },
    );
    const out = renderOgHtml(hostile);
    expect(out).not.toMatch(/<script>alert/);
    expect(out).not.toContain("<img src=x");
    expect(out).not.toContain("<svg onload");
    expect(out).not.toMatch(/content="[^"]*"[^>]*onerror/);
    expect(out).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(out.match(/<script/g)).toBeNull();
  });

  it("imagem com esquema perigoso (javascript:/data:) é descartada", () => {
    for (const evil of ["javascript:alert(1)", "data:text/html;base64,PHNjcmlwdD4="]) {
      const m = buildOgMeta({ ...event, cover_image_url: evil }, { origin: ORIGIN, param: "x", ref: null });
      expect(m.image).toBe(`${ORIGIN}/og-image.png`);
    }
  });

  it("evento não encontrado: metadados padrão do EasyTicket", () => {
    const m = buildOgMeta(null, { origin: ORIGIN, param: "nao_existe", ref: "abc" });
    expect(m.title).toBe("EasyTicket — Ingressos digitais para festas, shows e eventos");
    expect(m.image).toBe(`${ORIGIN}/og-image.png`);
    expect(m.redirectUrl).toBe(`${ORIGIN}/event/nao_existe?ref=abc`);
    const home = buildOgMeta(null, { origin: ORIGIN, param: null, ref: null });
    expect(home.redirectUrl).toBe(`${ORIGIN}/`);
  });
});

describe("fetchEventForOg", () => {
  const env = { url: "https://proj.supabase.co/", key: "anon-key" };
  const okResponse = (rows: unknown) => ({ ok: true, json: async () => rows }) as Response;

  it("busca por slug com os filtros e cabeçalhos certos", async () => {
    const fetchMock = vi.fn(async () => okResponse([event]));
    const result = await fetchEventForOg("pul_pari_ursanos", env, fetchMock as unknown as typeof fetch);
    expect(result?.title).toBe("Pul Pari Ursanos");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.startsWith("https://proj.supabase.co/rest/v1/events?select=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("id,slug,title,description,event_date,venue,location,cover_image_url,ticket_batches(");
    expect(url).toContain("&deleted_at=is.null");
    expect(url).toContain("&slug=eq.pul_pari_ursanos");
    expect(url).toContain("&limit=1");
    expect(init.headers).toMatchObject({ apikey: "anon-key", Authorization: "Bearer anon-key" });
  });

  it("UUID busca por id", async () => {
    const fetchMock = vi.fn(async () => okResponse([event]));
    await fetchEventForOg(UUID, env, fetchMock as unknown as typeof fetch);
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toContain(`&id=eq.${UUID}`);
  });

  it("sem variáveis de ambiente: não chama o Supabase e devolve null", async () => {
    const fetchMock = vi.fn();
    expect(await fetchEventForOg("a_b", {}, fetchMock as unknown as typeof fetch)).toBeNull();
    expect(await fetchEventForOg("a_b", { url: "https://x.co" }, fetchMock as unknown as typeof fetch)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("erro de rede, HTTP != 2xx, lista vazia ou JSON inválido: null (nunca lança)", async () => {
    expect(await fetchEventForOg("a_b", env, (async () => { throw new Error("rede"); }) as unknown as typeof fetch)).toBeNull();
    expect(await fetchEventForOg("a_b", env, (async () => ({ ok: false })) as unknown as typeof fetch)).toBeNull();
    expect(await fetchEventForOg("a_b", env, (async () => okResponse([])) as unknown as typeof fetch)).toBeNull();
    expect(await fetchEventForOg("a_b", env, (async () => ({ ok: true, json: async () => { throw new Error("json"); } })) as unknown as typeof fetch)).toBeNull();
  });

  it("estoura o tempo limite e devolve null", async () => {
    const hanging = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("abort"))))) as unknown as typeof fetch;
    expect(await fetchEventForOg("a_b", env, hanging, 20)).toBeNull();
  });
});

describe("handler", () => {
  const makeRes = () => {
    const res = {
      headers: {} as Record<string, string>,
      statusCode: 0,
      body: "",
      setHeader(name: string, value: string) { res.headers[name] = value; },
      status(code: number) { res.statusCode = code; return res; },
      send(body: string) { res.body = body; },
    };
    return res;
  };

  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://proj.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "anon-key");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("200 text/html com as meta tags do evento e cache de CDN", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => [event] }));
    vi.stubGlobal("fetch", fetchMock);
    const res = makeRes();
    await handler({ query: { slug: "pul_pari_ursanos", ref: "atletica_eng" }, headers: { host: "www.easyticket.dev.br" } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.headers["Content-Type"]).toBe("text/html; charset=utf-8");
    expect(res.headers["Cache-Control"]).toContain("s-maxage=300");
    expect(res.body).toContain("<title>Pul Pari Ursanos — Ingressos | EasyTicket</title>");
    expect(res.body).toContain('<meta property="og:image" content="https://cdn.example.com/capa.jpg" />');
    expect(res.body).toContain(`url=${ORIGIN}/event/pul_pari_ursanos?ref=atletica_eng`);
  });

  it("aceita VITE_SUPABASE_URL ou SUPABASE_URL e a chave anônima alternativa", async () => {
    // zera as variáveis VITE_ (o .env do projeto também as define nos testes) e usa só as alternativas
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("SUPABASE_URL", "https://alt.supabase.co");
    vi.stubEnv("SUPABASE_ANON_KEY", "alt-key");
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => [event] }));
    vi.stubGlobal("fetch", fetchMock);
    await handler({ query: { slug: "pul_pari_ursanos" } }, makeRes());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.startsWith("https://alt.supabase.co/rest/v1/events")).toBe(true);
    expect(init.headers).toMatchObject({ apikey: "alt-key" });
  });

  it("variáveis ausentes: 200 com os metadados padrão (e sem chamar a rede)", async () => {
    vi.unstubAllEnvs();
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_URL", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = makeRes();
    await handler({ query: { slug: "pul_pari_ursanos" } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("EasyTicket — Ingressos digitais para festas, shows e eventos");
    expect(res.body).toContain("/og-image.png");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("slug inválido (injeção) não chega ao banco e devolve o padrão", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = makeRes();
    await handler({ query: { slug: "x&select=*" } }, res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.body).toContain("EasyTicket — Ingressos digitais");
    expect(res.body).toContain(`<meta http-equiv="refresh" content="0;url=${ORIGIN}/" />`);
  });

  it("evento inexistente ou erro do Supabase: padrão, sem quebrar", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => [] })));
    const res = makeRes();
    await handler({ query: { slug: "nao_existe" } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("<title>EasyTicket — Ingressos digitais para festas, shows e eventos</title>");

    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("fora do ar"); }));
    const res2 = makeRes();
    await handler({ query: { slug: "nao_existe" } }, res2);
    expect(res2.statusCode).toBe(200);
  });

  it("lê o slug da URL quando não há req.query e ignora ref inválido", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => [event] })));
    const res = makeRes();
    await handler({ url: "/api/event-og?slug=pul_pari_ursanos&ref=%3Cx%3E" }, res);
    expect(res.body).toContain(`url=${ORIGIN}/event/pul_pari_ursanos" />`);
    expect(res.body).not.toMatch(/[?&]ref=/);
  });

  it("preview deployment usa o próprio host (x-forwarded-host)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => [{ ...event, cover_image_url: null }] })));
    const res = makeRes();
    await handler({ query: { slug: "pul_pari_ursanos" }, headers: { "x-forwarded-host": "preview-1.vercel.app" } }, res);
    expect(res.body).toContain("https://preview-1.vercel.app/og-image.png");
  });
});

describe("vercel.json", () => {
  const config = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "vercel.json"), "utf8")) as {
    rewrites: { source: string; destination: string; has?: { type: string; key: string; value: string }[] }[];
  };
  const [crawlerRule, ...rest] = config.rewrites;
  const regex = new RegExp(crawlerRule.has![0].value);

  it("rewrite /event/:slug -> /api/event-og só para User-Agent de rastreadores", () => {
    expect(crawlerRule.source).toBe("/event/:slug");
    expect(crawlerRule.destination).toBe("/api/event-og?slug=:slug");
    expect(crawlerRule.has).toHaveLength(1);
    expect(crawlerRule.has![0]).toMatchObject({ type: "header", key: "user-agent" });
  });

  it.each([
    "WhatsApp/2.23.20.0 A",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Facebot",
    "Twitterbot/1.0",
    "TelegramBot (like TwitterBot)",
    "Mozilla/5.0 (compatible; LinkedInBot/1.0; +https://www.linkedin.com)",
    "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "Mozilla/5.0 (compatible; Google-InspectionTool/1.0)",
  ])("casa com %s", (ua) => {
    expect(regex.test(ua)).toBe(true);
  });

  it.each([
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0",
    "curl/8.5.0",
  ])("não casa com navegador/ferramenta comum: %s", (ua) => {
    expect(regex.test(ua)).toBe(false);
  });

  it("a regra de SPA continua por último (navegadores normais seguem para o index.html)", () => {
    expect(rest[rest.length - 1]).toEqual({ source: "/(.*)", destination: "/index.html" });
    // antes da regra de SPA só pode haver o sitemap dinâmico dos eventos
    expect(rest.slice(0, -1)).toEqual([{ source: "/sitemap-eventos.xml", destination: "/api/sitemap-events" }]);
  });

  it("a função existe e exporta um handler", () => {
    expect(fs.existsSync(path.resolve(process.cwd(), "api/event-og.ts"))).toBe(true);
    expect(typeof handler).toBe("function");
  });
});
