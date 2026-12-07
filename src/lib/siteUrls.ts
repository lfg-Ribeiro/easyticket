/**
 * URLs oficiais do EasyTicket para links que saem do site (compartilhar evento, links de
 * indicação, redirecionamentos de e-mail, canonical/og). Sempre o domínio de produção, nunca
 * domínios de preview da Vercel, previews ou a origem atual do navegador.
 *
 * Mesmos valores de supabase/functions/_shared/siteUrls.ts (e-mails).
 */
export const PRODUCTION_ORIGIN = "https://www.easyticket.dev.br";
export const SITE_HOME_URL = `${PRODUCTION_ORIGIN}/`;
export const TICKETS_URL = `${PRODUCTION_ORIGIN}/tickets`;
export const AUTH_URL = `${PRODUCTION_ORIGIN}/auth`;
export const UPDATE_PASSWORD_URL = `${PRODUCTION_ORIGIN}/update-password`;
