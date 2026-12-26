// Cloudflare Pages Function — /event/:slug
// Rastreadores de prévia (WhatsApp, Facebook…) recebem as meta tags Open Graph do evento;
// navegadores seguem para o app (context.next()). Lógica em cloudflare/event-og.ts.
import { handleEventOgRequest } from "../../cloudflare/event-og";
import type { PagesContext } from "../../cloudflare/pages";

export const onRequest = (context: PagesContext<"slug">): Promise<Response> => handleEventOgRequest(context);
