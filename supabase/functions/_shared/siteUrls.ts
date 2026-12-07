// URLs oficiais do EasyTicket usadas em e-mails e links enviados para fora.
// Sempre o domínio de produção, nunca domínios de preview da Vercel, previews ou a origem da requisição.

export const SITE_URL = "https://www.easyticket.dev.br";
/** Botões "Ver meus ingressos / QR Code". */
export const TICKETS_URL = `${SITE_URL}/tickets`;
/** Botões de login ("Acessar minha conta"). */
export const AUTH_URL = `${SITE_URL}/auth`;
/** Destino dos links de definir/redefinir senha. */
export const UPDATE_PASSWORD_URL = `${SITE_URL}/update-password`;
export const TERMS_URL = `${SITE_URL}/termos`;
export const PRIVACY_URL = `${SITE_URL}/privacidade`;

/** Página pública do evento. */
export const eventPageUrl = (eventIdOrSlug: string) => `${SITE_URL}/event/${encodeURIComponent(eventIdOrSlug)}`;
