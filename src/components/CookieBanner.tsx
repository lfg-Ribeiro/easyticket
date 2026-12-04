import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Cookie } from "lucide-react";
import { Button } from "@/components/ui/button";

const STORAGE_KEY = "easyticket_cookie_consent_v1";

export function CookieBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) {
        setVisible(true);
      }
    } catch {
      setVisible(true);
    }
  }, []);

  const handleConsent = (choice: "accepted" | "essential_only") => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ status: choice, updatedAt: new Date().toISOString() }),
      );
    } catch {
      // Ignora erro de storage em modo privado restrito
    }
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div
      role="region"
      aria-label="Aviso de cookies e privacidade"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-4xl rounded-2xl border border-border bg-card/95 backdrop-blur-md p-4 sm:p-5 shadow-2xl"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0 mt-0.5">
            <Cookie className="h-5 w-5" />
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            Utilizamos cookies essenciais para autenticação e segurança das suas
            compras, além de cookies analíticos para melhorar sua experiência.
            Ao continuar, você concorda com nossa{" "}
            <Link
              to="/privacidade"
              className="text-primary font-medium hover:underline"
            >
              Política de Privacidade
            </Link>{" "}
            e{" "}
            <Link
              to="/termos"
              className="text-primary font-medium hover:underline"
            >
              Termos de Uso
            </Link>
            .
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleConsent("essential_only")}
            className="text-xs"
          >
            Apenas essenciais
          </Button>
          <Button
            size="sm"
            onClick={() => handleConsent("accepted")}
            className="text-xs"
          >
            Aceitar cookies
          </Button>
        </div>
      </div>
    </div>
  );
}
