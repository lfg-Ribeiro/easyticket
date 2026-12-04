/**
 * Consentimento de cookies (LGPD) — fonte única para o banner e para o analytics.
 *
 * O banner grava em localStorage `easyticket_cookie_consent_v1` = { status, updatedAt }:
 *  - "accepted"        -> cookies analíticos liberados (GA4 / Vercel Analytics)
 *  - "essential_only"  -> só cookies essenciais (login, segurança, checkout)
 *  - sem registro      -> ainda não escolheu (nada de analytics)
 *
 * Toda mudança dispara o evento `easyticket:cookie-consent` na janela, para o analytics reagir na
 * hora (sem recarregar). Outras abas são avisadas pelo evento nativo `storage`.
 */

export const COOKIE_CONSENT_KEY = "easyticket_cookie_consent_v1";
export const COOKIE_CONSENT_EVENT = "easyticket:cookie-consent";
/** Pedido para reabrir o banner (link "Preferências de cookies" no rodapé). */
export const COOKIE_PREFERENCES_EVENT = "easyticket:cookie-preferences";

export type ConsentStatus = "accepted" | "essential_only";

export interface StoredConsent {
  status: ConsentStatus;
  updatedAt: string;
}

/** Escolha salva, ou null se ainda não escolheu (ou se o storage estiver bloqueado). */
export function readConsent(): StoredConsent | null {
  try {
    const raw = localStorage.getItem(COOKIE_CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredConsent>;
    if (parsed?.status === "accepted" || parsed?.status === "essential_only") {
      return { status: parsed.status, updatedAt: String(parsed.updatedAt ?? "") };
    }
    return null;
  } catch {
    return null;
  }
}

/** Cookies analíticos liberados? */
export function hasAnalyticsConsent(): boolean {
  return readConsent()?.status === "accepted";
}

function notify(status: ConsentStatus | null) {
  try {
    window.dispatchEvent(new CustomEvent<ConsentStatus | null>(COOKIE_CONSENT_EVENT, { detail: status }));
  } catch {
    /* ambiente sem CustomEvent */
  }
}

/** Salva a escolha do banner e avisa quem estiver ouvindo (analytics). */
export function saveConsent(status: ConsentStatus): void {
  try {
    localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify({ status, updatedAt: new Date().toISOString() }));
  } catch {
    // modo privado restrito: a escolha vale só nesta página
  }
  notify(status);
}

/** Reabre o banner para a pessoa rever a escolha (o consentimento atual continua valendo até ela escolher de novo). */
export function openCookiePreferences(): void {
  try {
    window.dispatchEvent(new Event(COOKIE_PREFERENCES_EVENT));
  } catch {
    /* noop */
  }
}

/** Escuta mudanças de consentimento (nesta aba e em outras). Devolve a função para parar de ouvir. */
export function onConsentChange(listener: (status: ConsentStatus | null) => void): () => void {
  const local = (event: Event) => listener((event as CustomEvent<ConsentStatus | null>).detail ?? readConsent()?.status ?? null);
  const otherTab = (event: StorageEvent) => {
    if (event.key === COOKIE_CONSENT_KEY || event.key === null) listener(readConsent()?.status ?? null);
  };
  window.addEventListener(COOKIE_CONSENT_EVENT, local);
  window.addEventListener("storage", otherTab);
  return () => {
    window.removeEventListener(COOKIE_CONSENT_EVENT, local);
    window.removeEventListener("storage", otherTab);
  };
}
