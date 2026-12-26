/**
 * Sitemap dinâmico dos eventos no Cloudflare Pages (equivalente a api/sitemap-events.ts).
 * Nunca falha: sem variáveis de ambiente ou com erro no Supabase, devolve um sitemap vazio válido.
 */
import { fetchPublishedEvents, renderSitemap, todayInBrazil } from "../api/sitemap-events";
import { supabaseEnv, type PagesContext } from "./pages";

export interface SitemapOptions {
  fetchImpl?: typeof fetch;
  now?: Date;
}

export async function handleSitemapRequest(context: PagesContext, options: SitemapOptions = {}): Promise<Response> {
  const method = context.request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const events = await fetchPublishedEvents(supabaseEnv(context.env), options.fetchImpl ?? fetch, todayInBrazil(options.now));
  const xml = renderSitemap(events);
  return new Response(method === "HEAD" ? null : xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      // 1 h de cache; serve a versão anterior enquanto gera a nova
      "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
