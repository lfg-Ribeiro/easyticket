import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { Analytics } from "@vercel/analytics/react";
import { initAnalytics, isVercelAnalyticsEnabled, sanitizeUrlForAnalytics, trackPageView } from "@/lib/analytics";
import { useAnalyticsConsent } from "@/hooks/useAnalyticsConsent";

/**
 * Analytics do site, sempre condicionado ao consentimento LGPD:
 *  - Vercel Web Analytics: só é montado depois de "Aceitar cookies" e só em build da Vercel
 *    (no Cloudflare Pages o script /_vercel/insights não existe — nada é carregado);
 *  - GA4 (se VITE_GA_MEASUREMENT_ID existir): page_view a cada troca de rota, em qualquer host.
 * Fica dentro do <BrowserRouter> (precisa da rota atual).
 */
export function AnalyticsTracker() {
  const location = useLocation();
  const granted = useAnalyticsConsent();

  useEffect(() => initAnalytics(), []);

  // Depois dos efeitos da página (que ajustam o <title>): registra a nova rota
  useEffect(() => {
    trackPageView(`${location.pathname}${location.search}`);
  }, [location.pathname, location.search]);

  if (!granted || !isVercelAnalyticsEnabled()) return null;
  return (
    <Analytics
      // Nunca envia nome/e-mail/QR Code que algumas páginas levam na URL
      beforeSend={(event) => ({ ...event, url: sanitizeUrlForAnalytics(event.url) })}
    />
  );
}
