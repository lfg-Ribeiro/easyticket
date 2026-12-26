// Cloudflare Pages Function — /sitemap-eventos.xml (eventos publicados e futuros).
// Lógica em cloudflare/sitemap.ts; as páginas institucionais ficam em public/sitemap.xml.
import { handleSitemapRequest } from "../cloudflare/sitemap";
import type { PagesContext } from "../cloudflare/pages";

export const onRequest = (context: PagesContext): Promise<Response> => handleSitemapRequest(context);
