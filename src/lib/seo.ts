import { formatEventDate } from "@/lib/utils";
import { formatBRL } from "@/lib/purchase";
import type { PageMeta } from "@/hooks/usePageMeta";

export const SITE_NAME = "EasyTicket";
/** Endereço canônico do site em produção (www). */
export const PRODUCTION_ORIGIN = "https://www.easyticket.dev.br";
const PRODUCTION_HOSTS = ["easyticket.dev.br", "www.easyticket.dev.br"];
export const DEFAULT_OG_IMAGE_PATH = "/og-image.png";

export const HOME_TITLE = "EasyTicket — Ingressos digitais para festas, shows e eventos";
export const HOME_DESCRIPTION =
  "Compre ingressos para festas, shows e eventos com checkout rápido via PIX ou cartão e receba seu ingresso digital com QR Code na hora.";

/** Capa usada pela página do evento quando ele não tem imagem própria (não serve como imagem de compartilhamento). */
export const EVENT_FALLBACK_COVER =
  "https://images.unsplash.com/photo-1459749411175-04bf5292ceea?w=800&h=500&fit=crop";

/** "Meus Ingressos" -> "Meus Ingressos | EasyTicket" */
export const pageTitle = (name: string) => `${name} | ${SITE_NAME}`;

/**
 * Origem usada em canonical/og:url/og:image. Em produção (easyticket.dev.br ou www) é sempre a
 * versão www, para não existirem dois "canônicos"; em dev/preview, a própria origem.
 */
export function getSiteOrigin(loc: Pick<Location, "hostname" | "origin"> = window.location): string {
  return PRODUCTION_HOSTS.includes(loc.hostname) ? PRODUCTION_ORIGIN : loc.origin;
}

/** Torna absoluta uma URL de imagem/página ("/og-image.png" -> "https://…/og-image.png"). */
export function absoluteUrl(src: string, origin: string = getSiteOrigin()): string {
  try {
    return new URL(src, origin).toString();
  } catch {
    return src;
  }
}

/** Parâmetros de rastreamento: transitórios, não fazem parte do endereço público da página. */
const TRACKING_PARAM = /^(ref|utm_.+|fbclid|gclid|gbraid|wbraid|igshid|msclkid|yclid|ttclid|mc_cid|mc_eid|_ga|_gl)$/i;

/** URL canônica: sem hash e sem parâmetros de rastreamento (?ref=, utm_*, fbclid…), mantendo o caminho. */
export function cleanCanonicalUrl(href: string, origin: string = getSiteOrigin()): string {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return origin;
  }
  [...url.searchParams.keys()].forEach((key) => {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
  });
  url.hash = "";
  return url.toString();
}

export interface EventMetaInput {
  id?: string;
  loading: boolean;
  event: {
    id?: string;
    slug?: string | null;
    title: string;
    date: string;
    venue: string;
    location: string;
    image: string;
    price: number;
  } | null;
}

/** Meta da página do evento: genérica enquanto carrega, noindex se não existir, completa quando carrega. */
export function buildEventMeta({ id, loading, event }: EventMetaInput): PageMeta {
  if (loading) return {};
  if (!event) {
    return { title: pageTitle("Evento não encontrado"), description: "Este evento não está mais disponível.", noindex: true };
  }

  const date = formatEventDate(event.date, { day: "numeric", month: "long", year: "numeric" }, "");
  const place = [event.venue, event.location].filter(Boolean).join(", ");
  const price = event.price > 0 ? ` Ingressos a partir de ${formatBRL(event.price)}.` : "";
  const hasCover = !!event.image && event.image !== EVENT_FALLBACK_COVER;

  return {
    title: `${event.title} — Ingressos | ${SITE_NAME}`,
    description:
      `Garanta seu ingresso para ${event.title}${date ? ` em ${date}` : ""}${place ? ` no ${place}` : ""}.` +
      `${price} Compra rápida e segura no ${SITE_NAME}.`,
    image: hasCover ? event.image : absoluteUrl(DEFAULT_OG_IMAGE_PATH),
    // caminho limpo do evento: nunca carrega ?ref= nem outros parâmetros
    url: event.slug ? `/event/${event.slug}` : event.id ? `/event/${event.id}` : id ? `/event/${id}` : undefined,
  };
}

/* ------------------------------------------------------------------ páginas institucionais */

export const EVENTS_TITLE = pageTitle("Todos os eventos");
export const EVENTS_DESCRIPTION =
  "Veja todos os eventos com ingressos à venda no EasyTicket: festas, shows e baladas. Compre com PIX ou cartão e receba o QR Code na hora.";
export const TERMS_TITLE = pageTitle("Termos de Uso");
export const TERMS_DESCRIPTION =
  "Termos de Uso do EasyTicket: regras de compra de ingressos, taxas de serviço, cancelamentos, transferências e responsabilidades de compradores e organizadores.";
export const PRIVACY_TITLE = pageTitle("Política de Privacidade");
export const PRIVACY_DESCRIPTION =
  "Política de Privacidade do EasyTicket (LGPD): quais dados coletamos, para que usamos, cookies, compartilhamento e como exercer seus direitos.";

/* ------------------------------------------------------------------ dados estruturados */

/** Organização (o mesmo JSON-LD fixo do index.html). */
export const ORGANIZATION_JSONLD = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: SITE_NAME,
  url: `${PRODUCTION_ORIGIN}/`,
  logo: `${PRODUCTION_ORIGIN}/android-chrome-512x512.png`,
  email: "contato.easyticket@gmail.com",
  telephone: "+5545920025315",
  address: {
    "@type": "PostalAddress",
    addressLocality: "Foz do Iguaçu",
    addressRegion: "PR",
    addressCountry: "BR",
  },
  contactPoint: {
    "@type": "ContactPoint",
    contactType: "customer support",
    email: "contato.easyticket@gmail.com",
    telephone: "+5545920025315",
    areaServed: "BR",
    availableLanguage: ["Portuguese"],
  },
} as const;

/** Fuso dos eventos (Brasil, sem horário de verão desde 2019). */
const EVENT_UTC_OFFSET = "-03:00";

/** "2026-12-20" + "22:00:00" -> "2026-12-20T22:00:00-03:00" (sem hora: só a data). */
export function toEventIsoDate(date: string, time?: string | null): string {
  const day = (date || "").slice(0, 10);
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(time ?? "");
  if (!match) return day;
  const [, h, m, s = "00"] = match;
  return `${day}T${h.padStart(2, "0")}:${m}:${s}${EVENT_UTC_OFFSET}`;
}

const money = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

export interface EventJsonLdInput {
  id: string;
  slug?: string | null;
  title: string;
  description?: string;
  date: string;
  time?: string | null;
  venue?: string;
  location?: string;
  image?: string;
  price: number;
  availableTickets: number;
  sectors?: { price: number; soldOut: boolean }[];
  combos?: { soldOut: boolean }[];
}

/** schema.org Event da página do evento (nome, data/hora, local, imagem e oferta em BRL). */
export function buildEventJsonLd(event: EventJsonLdInput, origin: string = getSiteOrigin()): Record<string, unknown> {
  const url = absoluteUrl(event.slug ? `/event/${event.slug}` : `/event/${event.id}`, origin);
  const hasCover = !!event.image && event.image !== EVENT_FALLBACK_COVER;
  const onSale = (event.sectors ?? []).filter((s) => !s.soldOut);
  const combosOnSale = (event.combos ?? []).some((c) => !c.soldOut);
  const inStock = event.availableTickets > 0 || combosOnSale;
  const availability = `https://schema.org/${inStock ? "InStock" : "SoldOut"}`;
  const prices = onSale.map((s) => s.price);

  const offers =
    prices.length > 1
      ? {
          "@type": "AggregateOffer",
          url,
          priceCurrency: "BRL",
          lowPrice: money(Math.min(...prices)),
          highPrice: money(Math.max(...prices)),
          offerCount: prices.length,
          availability,
        }
      : {
          "@type": "Offer",
          url,
          priceCurrency: "BRL",
          price: money(prices[0] ?? event.price ?? 0),
          availability,
        };

  const description = (event.description ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  return {
    "@context": "https://schema.org",
    "@type": "Event",
    name: event.title,
    ...(description ? { description } : {}),
    startDate: toEventIsoDate(event.date, event.time),
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: {
      "@type": "Place",
      name: event.venue || event.location || SITE_NAME,
      address: {
        "@type": "PostalAddress",
        ...(event.location ? { streetAddress: event.location } : {}),
        addressCountry: "BR",
      },
    },
    image: [hasCover ? absoluteUrl(event.image!, origin) : absoluteUrl(DEFAULT_OG_IMAGE_PATH, origin)],
    url,
    offers,
    organizer: { "@type": "Organization", name: SITE_NAME, url: `${origin}/` },
  };
}

/** Lista de eventos de /eventos (schema.org ItemList com o link de cada evento). */
export function buildEventsListJsonLd(
  events: { id: string; slug?: string | null; title: string }[],
  origin: string = getSiteOrigin(),
): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Eventos com ingressos à venda",
    itemListElement: events.slice(0, 50).map((e, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: absoluteUrl(e.slug ? `/event/${e.slug}` : `/event/${e.id}`, origin),
      name: e.title,
    })),
  };
}
