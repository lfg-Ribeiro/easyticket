import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequest as eventFunction } from "../../functions/event/[[slug]]";
import { onRequest as sitemapFunction } from "../../functions/sitemap-eventos.xml";
import { handleEventOgRequest } from "../../cloudflare/event-og";
import { handleSitemapRequest } from "../../cloudflare/sitemap";
import {
  PREVIEW_CRAWLERS,
  SECURITY_HEADERS,
  appendVary,
  isPreviewCrawler,
  supabaseEnv,
  type PagesContext,
  type PagesEnv,
} from "../../cloudflare/pages";

const root = process.cwd();
const read = (file: string) => fs.readFileSync(path.resolve(root, file), "utf8");

const ENV: PagesEnv = { VITE_SUPABASE_URL: "https://proj.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "anon-key" };
const UA = {
  whatsapp: "WhatsApp/2.24.6.77 A",
  facebook: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  telegram: "TelegramBot (like TwitterBot)",
  inspection: "Mozilla/5.0 (compatible; Google-InspectionTool/1.0)",
  chrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
};
const SPA_HTML = "<!doctype html><html><body><div id=\"root\"></div></body></html>";

function makeContext(
  url: string,
  { ua = UA.chrome, method = "GET", slug, env = ENV }: { ua?: string; method?: string; slug?: string | string[]; env?: PagesEnv } = {},
) {
  const next = vi.fn(async () => new Response(SPA_HTML, { status: 200, headers: { "Content-Type": "text/html" } }));
  const context: PagesContext<"slug"> = {
    request: new Request(url, { method, headers: { "user-agent": ua } }),
    env,
    params: slug === undefined ? {} : { slug },
    next,
  };
  return { context, next };
}

const EVENT_ROW = {
  id: "123e4567-e89b-12d3-a456-426614174000",
  slug: "festa_x",
  title: `Festa <script>alert("x")</script> & "Amigos"`,
  description: null,
  event_date: "2027-03-01",
  venue: "Arena",
  location: "Foz do Iguaçu",
  cover_image_url: "https://cdn.example.com/capa.jpg",
  ticket_batches: [{ price: 40, available_quantity: 10 }],
};

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(JSON.stringify([EVENT_ROW]), { status: 200, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("rastreadores de prévia", () => {
  it("reconhece os rastreadores da lista (sem diferenciar maiúsculas)", () => {
    for (const ua of [UA.whatsapp, UA.facebook, UA.telegram, UA.inspection, "Twitterbot/1.0", "LinkedInBot/1.0", "Discordbot/2.0", "Slackbot-LinkExpanding 1.0", "Facebot", "whatsapp/2.0"]) {
      expect(isPreviewCrawler(ua), ua).toBe(true);
    }
    for (const ua of [UA.chrome, UA.iphone, "curl/8.0", "", null, undefined]) {
      expect(isPreviewCrawler(ua), String(ua)).toBe(false);
    }
  });

  it("mesma lista do vercel.json (os dois hosts se comportam igual)", () => {
    const vercel = JSON.parse(read("vercel.json"));
    const rule = vercel.rewrites.find((r: { source: string }) => r.source === "/event/:slug");
    const value: string = rule.has[0].value;
    const bots = value.replace(/^\.\*\(/, "").replace(/\)\.\*$/, "").split("|");
    expect([...bots].sort()).toEqual([...PREVIEW_CRAWLERS].sort());
  });
});

describe("functions/event/[[slug]].ts", () => {
  it("navegador: segue para o app (context.next()), sem consultar o Supabase", async () => {
    const { context, next } = makeContext("https://www.easyticket.dev.br/event/festa_x", { slug: ["festa_x"] });
    const res = await eventFunction(context);
    expect(next).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await res.text()).toBe(SPA_HTML);
    expect(res.headers.get("Vary")).toBe("User-Agent");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("iPhone (Safari) também segue para o app", async () => {
    const { context, next } = makeContext("https://www.easyticket.dev.br/event/festa_x", { slug: "festa_x", ua: UA.iphone });
    await eventFunction(context);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("WhatsApp: HTML com Open Graph do evento, tudo escapado", async () => {
    const { context, next } = makeContext("https://www.easyticket.dev.br/event/festa_x?ref=Atletica_Eng", { slug: ["festa_x"], ua: UA.whatsapp });
    const res = await eventFunction(context);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toMatch(/s-maxage=300/);
    expect(res.headers.get("Vary")).toBe("User-Agent");
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(res.headers.get(name)).toBe(value);

    const html = await res.text();
    expect(html).not.toContain("<script>");
    expect(html).toContain("Festa &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &quot;Amigos&quot;");
    const doc = new DOMParser().parseFromString(html, "text/html");
    const meta = (p: string) => doc.querySelector(`meta[property="${p}"]`)?.getAttribute("content");
    expect(meta("og:title")).toBe(`Festa <script>alert("x")</script> & "Amigos" — Ingressos | EasyTicket`);
    expect(meta("og:image")).toBe("https://cdn.example.com/capa.jpg");
    expect(meta("og:url")).toBe("https://www.easyticket.dev.br/event/festa_x");
    expect(doc.querySelector('meta[http-equiv="refresh"]')?.getAttribute("content")).toBe(
      "0;url=https://www.easyticket.dev.br/event/festa_x?ref=atletica_eng",
    );

    const [endpoint, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(endpoint).toMatch(/^https:\/\/proj\.supabase\.co\/rest\/v1\/events\?/);
    expect(endpoint).toContain("slug=eq.festa_x");
    expect((init.headers as Record<string, string>).apikey).toBe("anon-key");
  });

  it("slug inválido: card padrão, sem consultar o Supabase", async () => {
    const { context } = makeContext("https://www.easyticket.dev.br/event/x", { slug: "a,b)or(id.neq.0", ua: UA.facebook });
    const res = await handleEventOgRequest(context);
    expect(fetchMock).not.toHaveBeenCalled();
    const html = await res.text();
    expect(html).toContain("EasyTicket — Ingressos digitais");
  });

  it("sem variáveis de ambiente: card padrão (nunca quebra)", async () => {
    const { context } = makeContext("https://www.easyticket.dev.br/event/festa_x", { slug: "festa_x", ua: UA.telegram, env: {} });
    const res = await handleEventOgRequest(context);
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await res.text()).toContain('<meta property="og:image" content="https://www.easyticket.dev.br/og-image.png" />');
  });

  it("Supabase fora do ar: card padrão", async () => {
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    const { context } = makeContext("https://www.easyticket.dev.br/event/festa_x", { slug: "festa_x", ua: UA.whatsapp });
    const res = await handleEventOgRequest(context);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("EasyTicket — Ingressos digitais");
  });

  it("HEAD de rastreador: só cabeçalhos", async () => {
    const { context } = makeContext("https://www.easyticket.dev.br/event/festa_x", { slug: "festa_x", ua: UA.whatsapp, method: "HEAD" });
    const res = await handleEventOgRequest(context);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toBe("");
  });

  it("POST ou caminho com mais de um segmento: segue para o app (como o vercel.json)", async () => {
    const post = makeContext("https://www.easyticket.dev.br/event/festa_x", { slug: "festa_x", ua: UA.whatsapp, method: "POST" });
    await handleEventOgRequest(post.context);
    expect(post.next).toHaveBeenCalledTimes(1);
    const deep = makeContext("https://www.easyticket.dev.br/event/festa_x/extra", { slug: ["festa_x", "extra"], ua: UA.whatsapp });
    await handleEventOgRequest(deep.context);
    expect(deep.next).toHaveBeenCalledTimes(1);
    const bare = makeContext("https://www.easyticket.dev.br/event", { ua: UA.whatsapp });
    await handleEventOgRequest(bare.context);
    expect(bare.next).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("functions/sitemap-eventos.xml.ts", () => {
  const isValidXml = (xml: string) => !new DOMParser().parseFromString(xml, "application/xml").querySelector("parsererror");

  it("XML válido com os eventos publicados e futuros", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify([{ id: EVENT_ROW.id, slug: "festa_x", updated_at: "2026-12-20T10:00:00Z" }, { id: "123e4567-e89b-12d3-a456-426614174999", slug: null }]), { status: 200 }),
    );
    const { context } = makeContext("https://www.easyticket.dev.br/sitemap-eventos.xml");
    const res = await sitemapFunction(context);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toMatch(/s-maxage=3600/);
    const xml = await res.text();
    expect(isValidXml(xml)).toBe(true);
    expect(xml).toContain("<loc>https://www.easyticket.dev.br/event/festa_x</loc>");
    expect(xml).toContain("<loc>https://www.easyticket.dev.br/event/123e4567-e89b-12d3-a456-426614174999</loc>");
    expect(xml).toContain("<lastmod>2026-12-20</lastmod>");
    const endpoint = String(fetchMock.mock.calls[0][0]);
    expect(endpoint).toContain("published=eq.true");
    expect(endpoint).toContain("deleted_at=is.null");
    expect(endpoint).toContain("event_date=gte.");
  });

  it("sem variáveis de ambiente: sitemap vazio, mas válido", async () => {
    const { context } = makeContext("https://www.easyticket.dev.br/sitemap-eventos.xml", { env: {} });
    const res = await handleSitemapRequest(context);
    const xml = await res.text();
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(isValidXml(xml)).toBe(true);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).not.toContain("<url>");
  });

  it("erro no Supabase: sitemap vazio e válido", async () => {
    fetchMock.mockResolvedValueOnce(new Response("boom", { status: 500 }));
    const { context } = makeContext("https://www.easyticket.dev.br/sitemap-eventos.xml");
    const xml = await (await handleSitemapRequest(context)).text();
    expect(isValidXml(xml)).toBe(true);
  });

  it("método não suportado: 405", async () => {
    const { context } = makeContext("https://www.easyticket.dev.br/sitemap-eventos.xml", { method: "POST" });
    const res = await handleSitemapRequest(context);
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET, HEAD");
  });
});

describe("utilitários das Functions", () => {
  it("supabaseEnv aceita os mesmos nomes das funções da Vercel", () => {
    expect(supabaseEnv(ENV)).toEqual({ url: "https://proj.supabase.co", key: "anon-key" });
    expect(supabaseEnv({ SUPABASE_URL: " https://b.supabase.co ", SUPABASE_ANON_KEY: "k2" })).toEqual({ url: "https://b.supabase.co", key: "k2" });
    expect(supabaseEnv({ VITE_SUPABASE_URL: "", SUPABASE_PUBLISHABLE_KEY: "k3" })).toEqual({ url: undefined, key: "k3" });
    expect(supabaseEnv(undefined)).toEqual({ url: undefined, key: undefined });
  });

  it("appendVary não duplica", () => {
    expect(appendVary(null, "User-Agent")).toBe("User-Agent");
    expect(appendVary("Accept-Encoding", "User-Agent")).toBe("Accept-Encoding, User-Agent");
    expect(appendVary("accept-encoding, user-agent", "User-Agent")).toBe("accept-encoding, user-agent");
  });
});

describe("public/_headers e public/_redirects (Cloudflare Pages)", () => {
  const headers = read("public/_headers");
  const redirects = read("public/_redirects");
  const rules = headers.split("\n").filter((line) => line.trim() && !line.trim().startsWith("#") && !/^\s/.test(line));

  const block = (pattern: string) => {
    const lines = headers.split("\n");
    const start = lines.findIndex((line) => line.trim() === pattern);
    const out: Record<string, string> = {};
    for (const line of lines.slice(start + 1)) {
      if (!/^\s+\S/.test(line)) break;
      const [name, ...rest] = line.trim().split(":");
      out[name.trim()] = rest.join(":").trim();
    }
    return out;
  };

  it("cabeçalhos de segurança em tudo — os mesmos que as Functions enviam", () => {
    expect(block("/*")).toEqual(SECURITY_HEADERS);
  });

  it("assets com hash do Vite: cache imutável de 1 ano", () => {
    expect(block("/assets/*")).toEqual({ "Cache-Control": "public, max-age=31536000, immutable" });
  });

  it("dentro dos limites do Cloudflare (≤ 100 regras, linhas ≤ 2.000 caracteres)", () => {
    expect(rules.length).toBeLessThanOrEqual(100);
    expect(headers.split("\n").every((line) => line.length <= 2000)).toBe(true);
  });

  it("_redirects sem a regra curinga para /index.html (loop infinito no Cloudflare)", () => {
    const active = redirects.split("\n").filter((line) => line.trim() && !line.trim().startsWith("#"));
    expect(active.filter((line) => /index\.html/.test(line))).toEqual([]);
  });

  it("sem public/404.html (ele desligaria o fallback de SPA do Pages)", () => {
    expect(fs.existsSync(path.resolve(root, "public/404.html"))).toBe(false);
  });

  it("o vercel.json continua intacto (a Vercel segue funcionando durante a migração)", () => {
    const vercel = JSON.parse(read("vercel.json"));
    expect(vercel.rewrites.map((r: { source: string; destination: string }) => `${r.source} -> ${r.destination}`)).toEqual([
      "/event/:slug -> /api/event-og?slug=:slug",
      "/sitemap-eventos.xml -> /api/sitemap-events",
      "/(.*) -> /index.html",
    ]);
  });
});
