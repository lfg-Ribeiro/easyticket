/**
 * Vercel Serverless Function — prévia de links de evento para WhatsApp, Facebook, X, Telegram…
 *
 * Esses rastreadores NÃO executam JavaScript, então não enxergam as meta tags que o app React
 * define no navegador. O vercel.json encaminha /event/:slug para cá SOMENTE quando o User-Agent é
 * de um rastreador de prévia; navegadores normais continuam recebendo o app (SPA).
 *
 * GET /api/event-og?slug=<slug-ou-uuid>[&ref=<codigo>]
 *
 * Observações:
 *  - Arquivo autocontido (sem imports relativos): evita problemas de resolução ESM no deploy.
 *  - A tabela events não tem coluna de preço: o "a partir de" vem do menor preço dos lotes ativos.
 *  - Toda string dinâmica é escapada antes de entrar no HTML (título, local, imagem, etc.).
 */

const SITE_NAME = "EasyTicket";
const PRODUCTION_ORIGIN = "https://www.easyticket.dev.br";
const PRODUCTION_HOSTS = ["easyticket.dev.br", "www.easyticket.dev.br"];
const DEFAULT_TITLE = "EasyTicket — Ingressos digitais para festas, shows e eventos";
const DEFAULT_DESCRIPTION =
  "Compre ingressos para festas, shows e eventos com checkout rápido via PIX ou cartão e receba seu ingresso digital com QR Code na hora.";
const DEFAULT_IMAGE_PATH = "/og-image.png";
const FETCH_TIMEOUT_MS = 3500;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const REF_RE = /^[a-z0-9_-]{1,64}$/;

export interface OgBatch {
  price: number | string | null;
  is_active?: boolean | null;
  status?: string | null;
  available_quantity?: number | null;
}

export interface OgEvent {
  id: string;
  slug?: string | null;
  title: string;
  description?: string | null;
  event_date?: string | null;
  venue?: string | null;
  location?: string | null;
  cover_image_url?: string | null;
  ticket_batches?: OgBatch[] | null;
}

export interface OgMeta {
  title: string;
  description: string;
  image: string;
  /** true quando é o og-image padrão (1200x630): só nele declaramos as dimensões. */
  imageIsDefault: boolean;
  /** Endereço público do evento, sem parâmetros de rastreamento. */
  canonicalUrl: string;
  /** Destino do refresh: o mesmo endereço, preservando ?ref= quando informado. */
  redirectUrl: string;
  /** Texto do corpo (para quem lê o HTML em vez das meta tags). */
  summary: string;
}

/* ------------------------------------------------------------------ utilitários */

/** Escapa texto/atributos HTML (previne XSS por título, local, URL de imagem etc.). */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Aceita apenas UUID ou slug no formato do app; qualquer outra coisa vira null (nunca vai ao banco). */
export function normalizeSlugParam(value: unknown): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return null;
  let decoded = raw.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    return null;
  }
  return UUID_RE.test(decoded) || SLUG_RE.test(decoded) ? decoded.toLowerCase() : null;
}

export function normalizeRefParam(value: unknown): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return null;
  const ref = raw.trim().toLowerCase();
  return REF_RE.test(ref) ? ref : null;
}

/** Em produção (apex ou www) é sempre o www; em previews/dev usa o próprio host. */
export function getSiteOrigin(host?: string | null, proto = "https"): string {
  const hostname = (host ?? "").split(":")[0].toLowerCase();
  if (!hostname || PRODUCTION_HOSTS.includes(hostname)) return PRODUCTION_ORIGIN;
  return /^[a-z0-9.-]+$/.test(hostname) ? `${proto}://${host}` : PRODUCTION_ORIGIN;
}

/** Só URLs http(s) servem como imagem de compartilhamento (descarta javascript:, data:, etc.). */
export function absoluteHttpUrl(value: string | null | undefined, origin: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, origin);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** "2026-12-01" -> "1 de dezembro de 2026" (sem deslocar o dia por fuso horário). */
export function formatEventDate(date: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  if (!match) return "";
  const parsed = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString("pt-BR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
}

export const formatBRL = (value: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);

/** Menor preço entre os lotes com estoque disponível. */
export function startingPrice(batches: OgBatch[] | null | undefined): number | null {
  const usable = (batches ?? []).filter((b) => (b.available_quantity ?? 0) > 0 && b.price !== null);
  const prices = usable.map((b) => Number(b.price)).filter((n) => Number.isFinite(n) && n >= 0);
  return prices.length > 0 ? Math.min(...prices) : null;
}

/* ------------------------------------------------------------------ meta + HTML */

export function buildOgMeta(
  event: OgEvent | null,
  ctx: { origin: string; param: string | null; ref: string | null },
): OgMeta {
  const defaultImage = `${ctx.origin}${DEFAULT_IMAGE_PATH}`;

  if (!event || !event.title) {
    const home = ctx.param ? `${ctx.origin}/event/${ctx.param}` : `${ctx.origin}/`;
    return {
      title: DEFAULT_TITLE,
      description: DEFAULT_DESCRIPTION,
      image: defaultImage,
      imageIsDefault: true,
      canonicalUrl: ctx.param ? home : `${ctx.origin}/`,
      redirectUrl: ctx.ref && ctx.param ? `${home}?ref=${ctx.ref}` : home,
      summary: DEFAULT_DESCRIPTION,
    };
  }

  const path = `/event/${event.slug || event.id}`;
  const canonicalUrl = `${ctx.origin}${path}`;
  const date = formatEventDate(event.event_date);
  const place = [event.venue, event.location].filter(Boolean).join(", ");
  const price = startingPrice(event.ticket_batches);
  const cover = absoluteHttpUrl(event.cover_image_url, ctx.origin);

  const description =
    `Garanta seu ingresso para ${event.title}${date ? ` em ${date}` : ""}${place ? ` no ${place}` : ""}.` +
    `${price !== null && price > 0 ? ` Ingressos a partir de ${formatBRL(price)}.` : ""}` +
    ` Compra rápida e segura no ${SITE_NAME}.`;

  return {
    title: `${event.title} — Ingressos | ${SITE_NAME}`,
    description,
    image: cover ?? defaultImage,
    imageIsDefault: !cover,
    canonicalUrl,
    redirectUrl: ctx.ref ? `${canonicalUrl}?ref=${ctx.ref}` : canonicalUrl,
    summary: event.description?.trim() ? event.description.trim().slice(0, 300) : description,
  };
}

export function renderOgHtml(meta: OgMeta): string {
  const e = escapeHtml;
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>${e(meta.title)}</title>
<meta name="description" content="${e(meta.description)}" />
<link rel="canonical" href="${e(meta.canonicalUrl)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="${SITE_NAME}" />
<meta property="og:locale" content="pt_BR" />
<meta property="og:title" content="${e(meta.title)}" />
<meta property="og:description" content="${e(meta.description)}" />
<meta property="og:image" content="${e(meta.image)}" />${
    meta.imageIsDefault
      ? `
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />`
      : ""
  }
<meta property="og:url" content="${e(meta.canonicalUrl)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${e(meta.title)}" />
<meta name="twitter:description" content="${e(meta.description)}" />
<meta name="twitter:image" content="${e(meta.image)}" />
<meta http-equiv="refresh" content="0;url=${e(meta.redirectUrl)}" />
</head>
<body>
<h1>${e(meta.title)}</h1>
<p>${e(meta.summary)}</p>
<p><a href="${e(meta.redirectUrl)}">Abrir no ${SITE_NAME}</a></p>
</body>
</html>
`;
}

/* ------------------------------------------------------------------ busca no Supabase */

export interface OgEnv {
  url?: string;
  key?: string;
}

export function readEnv(): OgEnv {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  return {
    url: env.VITE_SUPABASE_URL || env.SUPABASE_URL,
    key: env.VITE_SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY,
  };
}

const SELECT =
  "id,slug,title,description,event_date,venue,location,cover_image_url,ticket_batches(price,available_quantity)";

/** Busca o evento (publicado e não excluído, pelo RLS + deleted_at) por UUID ou slug. Nunca lança. */
export async function fetchEventForOg(
  param: string,
  env: OgEnv,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<OgEvent | null> {
  if (!env.url || !env.key) {
    console.error("[event-og] Missing Supabase env vars:", { hasUrl: !!env.url, hasKey: !!env.key });
    return null;
  }

  const column = UUID_RE.test(param) ? "id" : "slug";
  const endpoint =
    `${env.url.replace(/\/+$/, "")}/rest/v1/events?select=${encodeURIComponent(SELECT)}` +
    `&deleted_at=is.null&${column}=eq.${encodeURIComponent(param)}&limit=1`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(endpoint, {
      headers: { apikey: env.key, Authorization: `Bearer ${env.key}`, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      console.error("[event-og] Supabase query failed:", response.status, errText);
      return null;
    }
    const rows = (await response.json()) as OgEvent[];
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch (err) {
    console.error("[event-og] Fetch error:", err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ handler */

interface ReqLike {
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
}

interface ResLike {
  status?: (code: number) => ResLike;
  statusCode?: number;
  setHeader: (name: string, value: string) => unknown;
  send?: (body: string) => unknown;
  end?: (body?: string) => unknown;
}

const header = (req: ReqLike, name: string) => {
  const value = req.headers?.[name];
  return Array.isArray(value) ? value[0] : value;
};

export default async function handler(req: ReqLike, res: ResLike): Promise<void> {
  let query = req.query ?? {};
  if (!req.query && req.url) {
    query = Object.fromEntries(new URL(req.url, "http://localhost").searchParams.entries());
  }

  const param = normalizeSlugParam(query.slug);
  const ref = normalizeRefParam(query.ref);
  const origin = getSiteOrigin(header(req, "x-forwarded-host") ?? header(req, "host"), "https");

  const event = param ? await fetchEventForOg(param, readEnv()) : null;
  const html = renderOgHtml(buildOgMeta(event, { origin, param, ref }));

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  // o evento muda pouco; o CDN guarda 5 min e serve o antigo enquanto atualiza
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
  if (typeof res.status === "function") {
    res.status(200);
    if (res.send) res.send(html);
    else res.end?.(html);
  } else {
    res.statusCode = 200;
    res.end?.(html);
  }
}
