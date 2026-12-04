import { Link } from "react-router-dom";
import { openCookiePreferences } from "@/lib/cookieConsent";
import { Mail, MessageCircle, MapPin, Ticket } from "lucide-react";
import { COMPANY_INFO } from "@/lib/contactInfo";

export function Footer() {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="border-t border-border bg-card/60 text-muted-foreground mt-16">
      <div className="container py-10">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {/* Marca & Localização */}
          <div className="space-y-3">
            <Link
              to="/"
              className="inline-flex items-center gap-2 text-foreground font-bold text-lg"
            >
              <div className="p-1.5 rounded-lg bg-primary/10 text-primary">
                <Ticket className="h-5 w-5" />
              </div>
              <span>{COMPANY_INFO.brandName}</span>
            </Link>
            <p className="text-sm leading-relaxed">
              Plataforma digital para descoberta, venda e gestão de ingressos
              para eventos com segurança e agilidade.
            </p>
            <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <MapPin className="h-3.5 w-3.5 text-primary shrink-0" />
              <span>{COMPANY_INFO.cityState}</span>
            </p>
          </div>

          {/* Institucional & Legal */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-foreground uppercase tracking-wider">
              Institucional e Legal
            </h3>
            <ul className="space-y-2 text-sm">
              <li>
                <Link
                  to="/eventos"
                  className="hover:text-foreground transition-colors"
                >
                  Todos os eventos
                </Link>
              </li>
              <li>
                <Link
                  to="/saiba-mais"
                  className="hover:text-foreground transition-colors"
                >
                  Para Organizadores
                </Link>
              </li>
              <li>
                <Link
                  to="/termos"
                  className="hover:text-foreground transition-colors"
                >
                  Termos de Uso
                </Link>
              </li>
              <li>
                <Link
                  to="/privacidade"
                  className="hover:text-foreground transition-colors"
                >
                  Política de Privacidade (LGPD)
                </Link>
              </li>
              <li>
                <button
                  type="button"
                  onClick={openCookiePreferences}
                  className="hover:text-foreground transition-colors text-left"
                >
                  Preferências de cookies
                </button>
              </li>
            </ul>
          </div>

          {/* Atendimento Oficial */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-foreground uppercase tracking-wider">
              Atendimento Oficial
            </h3>
            <ul className="space-y-2.5 text-sm">
              <li>
                <a
                  href={`mailto:${COMPANY_INFO.supportEmail}`}
                  className="inline-flex items-center gap-2 hover:text-foreground transition-colors"
                >
                  <Mail className="h-4 w-4 text-primary shrink-0" />
                  <span>{COMPANY_INFO.supportEmail}</span>
                </a>
              </li>
              <li>
                <a
                  href={COMPANY_INFO.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 hover:text-foreground transition-colors"
                >
                  <MessageCircle className="h-4 w-4 text-primary shrink-0" />
                  <span>WhatsApp: {COMPANY_INFO.whatsappDisplay}</span>
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-8 pt-6 border-t border-border flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
          <p>
            © {currentYear} {COMPANY_INFO.brandName}. Todos os direitos
            reservados.
          </p>
          <p>{COMPANY_INFO.cityState}</p>
        </div>
      </div>
    </footer>
  );
}
