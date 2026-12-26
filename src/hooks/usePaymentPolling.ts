import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { classifyPaymentCheck, isPaidOrderStatus, type PaymentPhase } from "@/lib/payment-status";
import {
  PAYMENT_MANUAL_CHECK_COOLDOWN_MS,
  PAYMENT_POLL_MAX_ATTEMPTS,
  nextPollDelay,
  pollingWindow,
} from "@/lib/payment-polling";

/**
 * polling   — verificando automaticamente (aba visível, dentro da janela)
 * paused    — aba em segundo plano: nada é chamado; ao voltar, confere na hora
 * timeout   — janela de 15 min (ou o teto de tentativas) acabou e o PIX segue pendente
 * confirmed / failed / expired — resultado final: para de verificar
 */
export type PaymentPollState = "polling" | "paused" | "timeout" | Exclude<PaymentPhase, "pending">;

export interface UsePaymentPollingOptions {
  paymentId?: string | null;
  orderId?: string | null;
  /** created_at do pedido (epoch ms), quando a página conseguiu ler o pedido. */
  createdAt?: number | null;
  /** false enquanto a página ainda carrega o pedido/evento (evita chamadas à toa). */
  enabled: boolean;
  /** Pedido já pago no banco: nem chama a Edge Function. */
  alreadyConfirmed?: boolean;
}

const isFinal = (state: PaymentPollState) => state === "confirmed" || state === "failed" || state === "expired";
const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

/**
 * Confirmação do PIX na tela pós-compra, com janela limitada, intervalo progressivo, pausa em
 * aba escondida e verificação manual. Nunca faz duas verificações ao mesmo tempo.
 *
 * Cada verificação lê primeiro o pedido no banco (sem efeito colateral): se o webhook do Asaas
 * já confirmou, não chama check-payment-status — que hoje reenvia o e-mail de confirmação a
 * cada chamada confirmada (cota do Resend Free).
 */
export function usePaymentPolling({ paymentId, orderId, createdAt = null, enabled, alreadyConfirmed = false }: UsePaymentPollingOptions) {
  const [state, setStateValue] = useState<PaymentPollState>(() => (!paymentId || alreadyConfirmed ? "confirmed" : "polling"));
  const [checking, setChecking] = useState(false);
  const [coolingDown, setCoolingDown] = useState(false);

  const stateRef = useRef(state);
  const setState = useCallback((next: PaymentPollState) => {
    stateRef.current = next;
    setStateValue(next);
  }, []);

  const mountedRef = useRef(true);
  const mountedAtRef = useRef(Date.now());
  const windowRef = useRef<{ start: number; deadline: number } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef<Promise<PaymentPhase> | null>(null);
  const attemptsRef = useRef(0);
  const lastManualRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current);
    };
  }, [clearTimer]);

  /** Uma verificação; se já houver uma em andamento, devolve a mesma (single-flight). */
  const checkOnce = useCallback((): Promise<PaymentPhase> => {
    if (inFlightRef.current) return inFlightRef.current;
    const run = (async (): Promise<PaymentPhase> => {
      attemptsRef.current += 1;
      setChecking(true);
      try {
        if (orderId) {
          const { data: row } = await supabase.from("orders").select("payment_status").eq("id", orderId).maybeSingle();
          if (row && isPaidOrderStatus(row.payment_status)) return "confirmed";
        }
        const { data, error } = await supabase.functions.invoke("check-payment-status", {
          body: { payment_id: paymentId, order_id: orderId },
        });
        if (error) {
          console.error("Payment status check error:", error);
          return "pending";
        }
        return classifyPaymentCheck(data);
      } catch (err) {
        console.error("Polling error:", err);
        return "pending";
      } finally {
        inFlightRef.current = null;
        if (mountedRef.current) setChecking(false);
      }
    })();
    inFlightRef.current = run;
    return run;
  }, [paymentId, orderId]);

  // Verificação automática
  useEffect(() => {
    if (!paymentId) return;
    if (alreadyConfirmed) {
      clearTimer();
      setState("confirmed");
      return;
    }
    if (!enabled || isFinal(stateRef.current)) return;

    windowRef.current ??= pollingWindow({ createdAt, mountedAt: mountedAtRef.current });
    const win = windowRef.current;
    let cancelled = false;

    const withinWindow = () => Date.now() < win.deadline && attemptsRef.current < PAYMENT_POLL_MAX_ATTEMPTS;

    const schedule = () => {
      clearTimer();
      if (cancelled || isFinal(stateRef.current)) return;
      if (isHidden()) {
        setState("paused");
        return;
      }
      if (!withinWindow()) {
        setState("timeout");
        return;
      }
      const now = Date.now();
      const delay = Math.max(0, Math.min(nextPollDelay(now - win.start), win.deadline - now));
      timerRef.current = setTimeout(() => void tick(), delay);
    };

    const tick = async () => {
      timerRef.current = null;
      if (cancelled || isFinal(stateRef.current)) return;
      if (isHidden()) {
        setState("paused");
        return;
      }
      const phase = await checkOnce();
      if (cancelled || !mountedRef.current || isFinal(stateRef.current)) return;
      if (phase !== "pending") {
        setState(phase);
        return;
      }
      schedule();
    };

    const onVisibilityChange = () => {
      if (cancelled || isFinal(stateRef.current)) return;
      if (isHidden()) {
        clearTimer();
        if (stateRef.current === "polling") setState("paused");
        return;
      }
      if (stateRef.current !== "paused") return;
      if (withinWindow()) {
        setState("polling");
        void tick(); // voltou para a aba: confere na hora
      } else {
        setState("timeout");
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    if (stateRef.current === "polling" || stateRef.current === "paused") {
      if (withinWindow()) {
        if (stateRef.current === "paused" && !isHidden()) setState("polling");
        void tick(); // primeira verificação imediata (ou pausa, se a aba já abriu escondida)
      } else {
        setState("timeout");
      }
    }

    return () => {
      cancelled = true;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [paymentId, enabled, alreadyConfirmed, createdAt, checkOnce, clearTimer, setState]);

  /** "Verificar pagamento agora": uma verificação na hora (com intervalo mínimo entre cliques). */
  const checkNow = useCallback(async (): Promise<PaymentPhase | null> => {
    if (!paymentId || stateRef.current === "confirmed" || stateRef.current === "failed") return null;
    const now = Date.now();
    if (now - lastManualRef.current < PAYMENT_MANUAL_CHECK_COOLDOWN_MS) return null;
    lastManualRef.current = now;
    setCoolingDown(true);
    if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current);
    cooldownTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setCoolingDown(false);
    }, PAYMENT_MANUAL_CHECK_COOLDOWN_MS);

    const phase = await checkOnce();
    if (!mountedRef.current) return phase;
    // Ainda pendente: o estado não muda (o "timeout" continua sem reiniciar a verificação automática)
    if (phase !== "pending") {
      clearTimer();
      setState(phase);
    }
    return phase;
  }, [paymentId, checkOnce, clearTimer, setState]);

  return { state, checking, coolingDown, checkNow };
}
