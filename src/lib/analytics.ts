/**
 * Analytics com respeito ao consentimento LGPD.
 *
 * - Google Analytics 4: só é carregado quando existe `VITE_GA_MEASUREMENT_ID` E a pessoa aceitou
 *   cookies no banner. Sem a variável, tudo aqui vira "não faz nada" (sem erro no console).
 * - Se a pessoa aceitar durante a visita, o GA4 é carregado na hora e a página atual é registrada.
 * - Se depois ela escolher "Apenas essenciais", nenhum evento novo é enviado e o GA recebe
 *   `consent: denied`.
 *
 * Eventos de funil: page_view, view_event, begin_checkout, purchase (moeda BRL).
 */
import { hasAnalyticsConsent, onConsentChange } from "@/lib/cookieConsent";

type Gtag = (...args: unknown[]) => void;
declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
  }
}

const GA_ID_RE = /^G-[A-Z0-9]{4,20}$/i;

/** ID do GA4 válido (ex.: "G-ABC123XYZ") ou null. */
export function getMeasurementId(raw: unknown = import.meta.env.VITE_GA_MEASUREMENT_ID): string | null {
  const id = typeof raw === "string" ? raw.trim() : "";
  return GA_ID_RE.test(id) ? id : null;
}

let loadedId: string | null = null;
let lastPagePath: string | null = null;

function gtag(..._args: unknown[]) {
  window.dataLayer = window.dataLayer || [];
  // o gtag.js espera o objeto `arguments`, não um array
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer.push(arguments);
}

/**
 * Parâmetros que podem ir para o analytics: só campanha/indicação. Todo o resto sai — a página de
 * compra, por exemplo, tem nome, e-mail e QR Code na URL, e isso nunca pode ir para o GA/Vercel.
 */
const ALLOWED_PARAMS = /^(utm_(source|medium|campaign|term|content)|ref|gclid)$/i;

/** URL (absoluta ou caminho) sem dados pessoais: mantém o caminho e só os parâmetros de campanha. */
export function sanitizeUrlForAnalytics(url: string): string {
  try {
    const parsed = new URL(url, window.location.origin);
    [...parsed.searchParams.keys()].forEach((key) => {
      if (!ALLOWED_PARAMS.test(key)) parsed.searchParams.delete(key);
    });
    parsed.hash = "";
    return /^https?:\/\//i.test(url) ? parsed.toString() : `${parsed.pathname}${parsed.search}`;
  } catch {
    return url.split(/[?#]/)[0];
  }
}

/** Apaga os cookies do GA (_ga, _ga_XXXX) quando a pessoa revoga o consentimento. */
function clearGaCookies() {
  try {
    const host = window.location.hostname;
    const domains = ["", host, `.${host}`, `.${host.split(".").slice(-3).join(".")}`];
    document.cookie
      .split(";")
      .map((c) => c.split("=")[0].trim())
      .filter((name) => name === "_ga" || name.startsWith("_ga_") || name === "_gid")
      .forEach((name) => {
        for (const domain of domains) {
          document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ""}`;
        }
      });
  } catch {
    /* noop */
  }
}

/**
 * Vercel Web Analytics só existe nos deploys da Vercel (/_vercel/insights). O vite.config.ts grava
 * VITE_VERCEL_ANALYTICS="true" só em build na Vercel — no Cloudflare Pages fica desligado.
 */
export function isVercelAnalyticsEnabled(): boolean {
  return import.meta.env.VITE_VERCEL_ANALYTICS === "true";
}

/** Carrega o GA4 (uma vez). Só chame com consentimento. */
function loadGa(id: string) {
  if (loadedId === id) return;
  window.gtag = window.gtag || (gtag as Gtag);
  window.gtag("consent", "default", {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    analytics_storage: "granted",
  });
  window.gtag("js", new Date());
  // page_view é enviado manualmente a cada troca de rota (SPA)
  window.gtag("config", id, {
    send_page_view: false,
    anonymize_ip: true,
    page_location: `${window.location.origin}${sanitizeUrlForAnalytics(`${window.location.pathname}${window.location.search}`)}`,
  });
  if (!document.querySelector(`script[data-ga4="${id}"]`)) {
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    script.dataset.ga4 = id;
    document.head.appendChild(script);
  }
  loadedId = id;
}

/** Analytics pode enviar algo agora? (consentimento + GA configurado) */
export function analyticsEnabled(): boolean {
  return !!getMeasurementId() && hasAnalyticsConsent();
}

function send(name: string, params: Record<string, unknown>) {
  const id = getMeasurementId();
  if (!id || !hasAnalyticsConsent()) return;
  try {
    loadGa(id);
    window.gtag?.("event", name, params);
  } catch {
    /* analytics nunca pode quebrar a página */
  }
}

/** page_view da rota atual (chamado a cada troca de rota). */
export function trackPageView(path: string = `${window.location.pathname}${window.location.search}`) {
  const clean = sanitizeUrlForAnalytics(path);
  lastPagePath = clean;
  send("page_view", {
    page_path: clean,
    page_location: `${window.location.origin}${clean}`,
    page_title: document.title,
  });
}

export interface AnalyticsItem {
  item_id: string;
  item_name: string;
  item_category?: string;
  item_variant?: string;
  price?: number;
  quantity?: number;
}

/** Página do evento aberta. */
export function trackViewEvent(event: { id: string; title: string; price?: number; category?: string }) {
  send("view_event", {
    currency: "BRL",
    value: event.price ?? 0,
    event_id: event.id,
    event_name: event.title,
    items: [{ item_id: event.id, item_name: event.title, item_category: event.category, price: event.price }],
  });
}

/** Início do checkout (reserva dos ingressos). */
export function trackBeginCheckout(data: { value: number; items: AnalyticsItem[] }) {
  send("begin_checkout", { currency: "BRL", value: data.value, items: data.items });
}

const PURCHASE_SENT_PREFIX = "easyticket_ga_purchase_";

/** Compra confirmada — enviada uma única vez por pedido (mesmo recarregando a página). */
export function trackPurchase(data: { transactionId: string; value: number; items: AnalyticsItem[] }) {
  if (!data.transactionId || !analyticsEnabled()) return;
  const key = `${PURCHASE_SENT_PREFIX}${data.transactionId}`;
  try {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, "1");
  } catch {
    /* sem storage: envia mesmo assim */
  }
  send("purchase", { transaction_id: data.transactionId, currency: "BRL", value: data.value, items: data.items });
}

/**
 * Liga o analytics ao banner de cookies: se já houver consentimento, carrega o GA4; se a pessoa
 * aceitar durante a visita, carrega na hora e registra a página atual; se recusar depois, avisa o
 * GA (`analytics_storage: denied`). Devolve a função para desligar o listener.
 */
export function initAnalytics(): () => void {
  const id = getMeasurementId();
  if (!id) return () => {};
  if (hasAnalyticsConsent()) loadGa(id);
  return onConsentChange((status) => {
    if (status === "accepted") {
      loadGa(id);
      trackPageView(lastPagePath ?? undefined);
    } else {
      if (loadedId) window.gtag?.("consent", "update", { analytics_storage: "denied" });
      clearGaCookies();
    }
  });
}

/** Só para testes. */
export function __resetAnalyticsForTests() {
  loadedId = null;
  lastPagePath = null;
}

/** Linhas do carrinho (setores avulsos e combos) no formato `items` do GA4. */
export function cartToAnalyticsItems(
  event: { id: string; title: string; category?: string },
  lines: {
    kind: "batch" | "combo";
    sector: string;
    batchId?: string;
    batchName?: string;
    comboId?: string;
    comboTitle?: string;
    unitPrice: number;
    quantity: number;
  }[],
): AnalyticsItem[] {
  return lines.map((l) => ({
    item_id: (l.kind === "combo" ? l.comboId : l.batchId) ?? event.id,
    item_name: l.kind === "combo" ? `${event.title} — ${l.comboTitle ?? "Combo"}` : `${event.title} — ${l.sector}`,
    item_category: event.category,
    item_variant: l.kind === "combo" ? "combo" : l.batchName,
    price: l.unitPrice,
    quantity: l.quantity,
  }));
}
