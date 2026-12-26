/**
 * Prévia de links de evento no Cloudflare Pages (equivalente ao vercel.json + api/event-og.ts).
 *
 * /event/:slug — rastreadores de prévia (WhatsApp, Facebook, X, Telegram…) recebem um HTML com
 * as meta tags Open Graph do evento; navegadores seguem direto para o app (context.next()).
 * Reaproveita as funções puras de api/event-og.ts (mesmo HTML, mesmo escape, mesma busca).
 */
import {
  buildOgMeta,
  fetchEventForOg,
  getSiteOrigin,
  normalizeRefParam,
  normalizeSlugParam,
  renderOgHtml,
} from "../api/event-og";
import { SECURITY_HEADERS, appendVary, isPreviewCrawler, supabaseEnv, withHeaders, type PagesContext } from "./pages";

export interface EventOgOptions {
  fetchImpl?: typeof fetch;
}

const segmentsOf = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : value ? [value] : []).filter((segment) => segment !== "");

/** Navegador (ou rota que não é de evento): o app, com Vary: User-Agent e os cabeçalhos de segurança. */
async function passThrough(context: PagesContext<"slug">): Promise<Response> {
  const response = await context.next();
  return withHeaders(response, { ...SECURITY_HEADERS, Vary: appendVary(response.headers.get("Vary"), "User-Agent") });
}

export async function handleEventOgRequest(context: PagesContext<"slug">, options: EventOgOptions = {}): Promise<Response> {
  const { request } = context;
  const method = request.method.toUpperCase();
  const segments = segmentsOf(context.params.slug);

  if ((method !== "GET" && method !== "HEAD") || segments.length !== 1 || !isPreviewCrawler(request.headers.get("user-agent"))) {
    return passThrough(context);
  }

  const param = normalizeSlugParam(segments[0]);
  const ref = normalizeRefParam(new URL(request.url).searchParams.get("ref"));
  const event = param ? await fetchEventForOg(param, supabaseEnv(context.env), options.fetchImpl ?? fetch) : null;
  const html = renderOgHtml(buildOgMeta(event, { origin: getSiteOrigin(), param, ref }));

  return new Response(method === "HEAD" ? null : html, {
    status: 200,
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      // o evento muda pouco: 5 min de cache, servindo o antigo enquanto atualiza (como na Vercel)
      "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=600",
      Vary: "User-Agent",
    },
  });
}
