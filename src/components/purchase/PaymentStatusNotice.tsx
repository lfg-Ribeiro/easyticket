import { Link } from "react-router-dom";
import { CircleX, Clock, Loader2, RefreshCw, Ticket, TimerOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { COMPANY_INFO } from "@/lib/contactInfo";
import type { PaymentPollState } from "@/hooks/usePaymentPolling";

export type PaymentNoticeState = Extract<PaymentPollState, "paused" | "timeout" | "expired" | "failed">;

interface PaymentStatusNoticeProps {
  state: PaymentNoticeState;
  checking: boolean;
  /** Logo depois de um clique: evita marteladas na verificação. */
  coolingDown?: boolean;
  onCheckNow: () => void;
  /** Link público do evento (para gerar um novo PIX). */
  eventHref?: string | null;
}

const COPY: Record<PaymentNoticeState, { title: string; body: string }> = {
  paused: {
    title: "Verificação pausada",
    body: "Pausamos a verificação automática enquanto esta aba está em segundo plano. Quando você voltar, conferimos o pagamento na hora.",
  },
  timeout: {
    title: "Ainda não recebemos a confirmação",
    body: "Se você já pagou o PIX, fique tranquilo: assim que o banco confirmar, seus ingressos aparecem em Meus Ingressos e enviamos um e-mail. Você também pode verificar agora.",
  },
  expired: {
    title: "O prazo deste PIX terminou",
    body: "Não identificamos o pagamento dentro do prazo. Se você pagou mesmo assim, ele ainda é reconhecido e os ingressos são emitidos — verifique agora. Se não pagou, volte ao evento para gerar um novo PIX.",
  },
  failed: {
    title: "Nenhum ingresso foi emitido",
    body: "Este pagamento foi cancelado, estornado ou está em contestação, e não há ingressos emitidos para ele.",
  },
};

const ICONS = { paused: Clock, timeout: Clock, expired: TimerOff, failed: CircleX } as const;

/** Aviso calmo para o PIX que ainda não confirmou (ou não vai confirmar), com verificação manual. */
export function PaymentStatusNotice({ state, checking, coolingDown = false, onCheckNow, eventHref }: PaymentStatusNoticeProps) {
  const { title, body } = COPY[state];
  const Icon = ICONS[state];
  const canCheck = state !== "failed";

  return (
    <section
      aria-labelledby="payment-notice-title"
      data-testid="payment-status-notice"
      data-state={state}
      className="space-y-4 rounded-2xl border border-border bg-card p-5 text-left shadow-card"
    >
      <div className="flex items-start gap-3">
        <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${state === "failed" ? "text-destructive" : "text-primary"}`} aria-hidden="true" />
        <div className="space-y-1">
          <h2 id="payment-notice-title" className="text-sm font-semibold text-foreground">
            {title}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">{body}</p>
          {state === "failed" && (
            <p className="text-sm text-muted-foreground">
              Dúvidas?{" "}
              <a className="font-medium text-primary underline-offset-4 hover:underline" href={`mailto:${COMPANY_INFO.supportEmail}`}>
                Fale com o suporte
              </a>
              .
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        {canCheck && (
          <Button type="button" onClick={onCheckNow} disabled={checking || coolingDown} className="gap-2 sm:flex-1">
            {checking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
            {checking ? "Verificando…" : "Verificar pagamento agora"}
          </Button>
        )}
        {(state === "expired" || state === "failed") && eventHref ? (
          <Button asChild variant="outline" className="sm:flex-1">
            <Link to={eventHref}>Voltar ao evento</Link>
          </Button>
        ) : (
          state !== "paused" && (
            <Button asChild variant="outline" className="gap-2 sm:flex-1">
              <Link to="/tickets">
                <Ticket className="h-4 w-4" aria-hidden="true" />
                Ir para Meus Ingressos
              </Link>
            </Button>
          )
        )}
      </div>
    </section>
  );
}
