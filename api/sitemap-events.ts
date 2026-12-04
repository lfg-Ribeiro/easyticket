/**
 * Vercel Serverless Function — sitemap dinâmico dos eventos publicados.
 *
 * GET /sitemap-eventos.xml  (vercel.json reescreve para /api/sitemap-events)
 *
 * Lista os eventos publicados, não excluídos e de hoje em diante (mesma regra da vitrine),
 * com o endereço público /event/<slug> (ou /event/<id> nos eventos antigos sem slug).
 * As páginas institucionais ficam no sitemap estático public/sitemap.xml.
 *
 * Observações:
 *  - Arquivo autocontido (sem imports relativos), como api/event-og.ts.
 *  - Usa a chave pública (anon) do Supabase: o RLS só devolve eventos publicados.
 *  - Nunca falha: sem variáveis de ambiente ou com erro no Supabase, devolve um sitemap vazio
 *    válido (os buscadores tentam de novo depois).
 */

const PRODUCTION_ORIGIN = "https://www.easyticket.dev.br";
const FETCH_TIMEOUT_MS = 4000;
const MAX_URLS = 5000;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SitemapEvent {
  id: string;
  slug?: string | null;
  event_date?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export interface SitemapEnv {
  url?: string;
  key?: string;
}

export function readEnv(): SitemapEnv {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  return {
    url: env.VITE_SUPABASE_URL || env.SUPABASE_URL,
    key: env.VITE_SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY,
  };
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** "AAAA-MM-DD" de hoje no fuso do Brasil (eventos de hoje ainda aparecem). */
export function todayInBrazil(now: Date = new Date()): string {
  return new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Endereço público do evento (slug quando houver; senão o id). */
export function eventLoc(event: SitemapEvent, origin = PRODUCTION_ORIGIN): string | null {
  const slug = (event.slug ?? "").trim();
  if (slug && SLUG_RE.test(slug)) return `${origin}/event/${encodeURIComponent(slug)}`;
  if (UUID_RE.test(event.id)) return `${origin}/event/${event.id}`;
  return null;
}

/** Monta o XML do sitemap (sempre válido, mesmo sem eventos). */
export function renderSitemap(events: SitemapEvent[], origin = PRODUCTION_ORIGIN): string {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const event of events) {
    const loc = eventLoc(event, origin);
    if (!loc || seen.has(loc)) continue;
    seen.add(loc);
    const lastmod = (event.updated_at || event.created_at || "").slice(0, 10);
    urls.push(
      [
        "  <url>",
        `    <loc>${escapeXml(loc)}</loc>`,
        /^\d{4}-\d{2}-\d{2}$/.test(lastmod) ? `    <lastmod>${lastmod}</lastmod>` : null,
        "    <changefreq>daily</changefreq>",
        "    <priority>0.8</priority>",
        "  </url>",
      ]
        .filter(Boolean)
        .join("\n"),
    );
    if (urls.length >= MAX_URLS) break;
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

/** Eventos publicados, não excluídos e futuros. Nunca lança (erro => lista vazia). */
export async function fetchPublishedEvents(
  env: SitemapEnv,
  fetchImpl: typeof fetch = fetch,
  today: string = todayInBrazil(),
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<SitemapEvent[]> {
  if (!env.url || !env.key) {
    console.error("[sitemap-events] Missing Supabase env vars:", { hasUrl: !!env.url, hasKey: !!env.key });
    return [];
  }
  const endpoint =
    `${env.url.replace(/\/+$/, "")}/rest/v1/events?select=id,slug,event_date,updated_at,created_at` +
    `&published=eq.true&deleted_at=is.null&event_date=gte.${encodeURIComponent(today)}` +
    `&order=event_date.asc&limit=${MAX_URLS}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(endpoint, {
      headers: { apikey: env.key, Authorization: `Bearer ${env.key}`, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      console.error("[sitemap-events] Supabase query failed:", response.status);
      return [];
    }
    const rows = (await response.json()) as SitemapEvent[];
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    console.error("[sitemap-events] Fetch error:", err);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

interface ResLike {
  setHeader(name: string, value: string): void;
  status?(code: number): ResLike;
  send?(body: string): void;
  end?(body?: string): void;
  statusCode?: number;
}

export default async function handler(_req: unknown, res: ResLike): Promise<void> {
  const xml = renderSitemap(await fetchPublishedEvents(readEnv()));
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  // 1h na CDN; serve a versão anterior enquanto gera a nova
  res.setHeader("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
  if (typeof res.status === "function") {
    res.status(200);
    if (res.send) res.send(xml);
    else res.end?.(xml);
  } else {
    res.statusCode = 200;
    res.end?.(xml);
  }
}
