import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePaymentPolling, type UsePaymentPollingOptions } from "./usePaymentPolling";

const invoke = vi.fn();
const orderRow = { current: null as null | { payment_status: string } };

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: orderRow.current, error: null }),
      };
      return query;
    },
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
  },
}));

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const PENDING = { data: { status: "pending", asaas_status: "PENDING" }, error: null };

let visibility: DocumentVisibilityState = "visible";
const setVisibility = async (value: DocumentVisibilityState) => {
  visibility = value;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const setup = (options: Partial<UsePaymentPollingOptions> = {}) =>
  renderHook((props: UsePaymentPollingOptions) => usePaymentPolling(props), {
    initialProps: { paymentId: "pay_1", orderId: "order_1", enabled: true, ...options },
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
  invoke.mockReset();
  invoke.mockResolvedValue(PENDING);
  orderRow.current = null;
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("usePaymentPolling — janela e intervalo progressivo", () => {
  it("verifica na hora e depois a cada 5 s nos 2 primeiros minutos", async () => {
    const { result } = setup();
    await advance(0);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("check-payment-status", { body: { payment_id: "pay_1", order_id: "order_1" } });
    expect(result.current.state).toBe("polling");

    await advance(4_999);
    expect(invoke).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(invoke).toHaveBeenCalledTimes(2);
    await advance(2 * MINUTE - 5 * SECOND);
    expect(invoke).toHaveBeenCalledTimes(25); // 1 + 24 (a cada 5 s por 2 min)
  });

  it("passa para 10 s depois de 2 min e 15 s depois de 5 min", async () => {
    setup();
    await advance(2 * MINUTE);
    const at2min = invoke.mock.calls.length;
    await advance(MINUTE);
    expect(invoke.mock.calls.length - at2min).toBe(6); // 60 s / 10 s
    await advance(2 * MINUTE);
    const at5min = invoke.mock.calls.length;
    await advance(MINUTE);
    expect(invoke.mock.calls.length - at5min).toBe(4); // 60 s / 15 s
  });

  it("para em 15 min (timeout) com um número limitado de chamadas", async () => {
    const { result } = setup();
    await advance(15 * MINUTE);
    const total = invoke.mock.calls.length;
    expect(result.current.state).toBe("timeout");
    expect(total).toBeGreaterThan(70);
    expect(total).toBeLessThanOrEqual(90);
    await advance(60 * MINUTE);
    expect(invoke).toHaveBeenCalledTimes(total); // nada depois da janela
  });

  it("a janela conta da criação do pedido (com pelo menos 1 min depois de abrir a página)", async () => {
    const { result } = setup({ createdAt: Date.now() - 14 * MINUTE });
    await advance(0);
    expect(invoke).toHaveBeenCalledTimes(1);
    await advance(60 * SECOND);
    expect(result.current.state).toBe("timeout");
    const total = invoke.mock.calls.length;
    expect(total).toBeLessThanOrEqual(6); // 1 min a cada 15 s (+ a imediata e a do fim)
    await advance(10 * MINUTE);
    expect(invoke).toHaveBeenCalledTimes(total);
  });

  it("não chama nada enquanto a página carrega (enabled = false)", async () => {
    const { rerender } = setup({ enabled: false });
    await advance(MINUTE);
    expect(invoke).not.toHaveBeenCalled();
    rerender({ paymentId: "pay_1", orderId: "order_1", enabled: true });
    await advance(0);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("sem paymentId (cartão) já nasce confirmado e não chama nada", async () => {
    const { result } = setup({ paymentId: null });
    await advance(MINUTE);
    expect(result.current.state).toBe("confirmed");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("erros da Edge Function não param a verificação (contam como tentativa)", async () => {
    invoke.mockResolvedValueOnce({ data: null, error: new Error("502") }).mockRejectedValueOnce(new Error("rede"));
    const { result } = setup();
    await advance(10 * SECOND);
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(result.current.state).toBe("polling");
  });
});

describe("usePaymentPolling — resultados finais", () => {
  it.each([
    [{ status: "confirmed", asaas_status: "RECEIVED" }, "confirmed"],
    [{ status: "received_in_cash", asaas_status: "RECEIVED_IN_CASH" }, "confirmed"],
    [{ status: "overdue", asaas_status: "OVERDUE" }, "expired"],
    [{ status: "refunded", asaas_status: "REFUNDED" }, "failed"],
    [{ status: "chargeback_requested", asaas_status: "CHARGEBACK_REQUESTED" }, "failed"],
  ])("%o → %s e para de verificar", async (data, expected) => {
    invoke.mockResolvedValueOnce(PENDING).mockResolvedValueOnce({ data, error: null });
    const { result } = setup();
    await advance(5 * SECOND);
    expect(result.current.state).toBe(expected);
    expect(invoke).toHaveBeenCalledTimes(2);
    await advance(10 * MINUTE);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("pedido já pago no banco (webhook): confirma SEM chamar a Edge Function (sem e-mail duplicado)", async () => {
    const { result } = setup();
    await advance(0);
    expect(invoke).toHaveBeenCalledTimes(1);
    orderRow.current = { payment_status: "confirmed" };
    await advance(5 * SECOND);
    expect(result.current.state).toBe("confirmed");
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("alreadyConfirmed (pedido lido como pago) não chama nada", async () => {
    const { result } = setup({ alreadyConfirmed: true });
    await advance(MINUTE);
    expect(result.current.state).toBe("confirmed");
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("usePaymentPolling — aba em segundo plano", () => {
  it("pausa com a aba escondida e confere na hora quando ela volta", async () => {
    const { result } = setup();
    await advance(0);
    expect(invoke).toHaveBeenCalledTimes(1);

    await setVisibility("hidden");
    expect(result.current.state).toBe("paused");
    await advance(5 * MINUTE);
    expect(invoke).toHaveBeenCalledTimes(1); // nada enquanto escondida

    await setVisibility("visible");
    await advance(0);
    expect(result.current.state).toBe("polling");
    expect(invoke).toHaveBeenCalledTimes(2); // verificação imediata ao voltar
  });

  it("voltar depois da janela: vira timeout sem chamar", async () => {
    const { result } = setup();
    await advance(0);
    await setVisibility("hidden");
    await advance(20 * MINUTE);
    await setVisibility("visible");
    await advance(0);
    expect(result.current.state).toBe("timeout");
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("aba que já abre escondida começa pausada", async () => {
    visibility = "hidden";
    const { result } = setup();
    await advance(MINUTE);
    expect(result.current.state).toBe("paused");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("nunca faz duas verificações ao mesmo tempo (resposta lenta + aba voltando)", async () => {
    let resolveSlow: (value: typeof PENDING) => void = () => {};
    invoke.mockImplementationOnce(() => new Promise((resolve) => (resolveSlow = resolve)));
    const { result } = setup();
    await advance(0);
    await setVisibility("hidden");
    await setVisibility("visible");
    await advance(0);
    expect(invoke).toHaveBeenCalledTimes(1);
    await act(async () => resolveSlow(PENDING));
    await advance(0);
    expect(result.current.state).toBe("polling");
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

describe("usePaymentPolling — 'Verificar pagamento agora'", () => {
  it("depois do timeout: uma verificação; pendente continua em timeout, sem reiniciar o automático", async () => {
    const { result } = setup();
    await advance(15 * MINUTE);
    expect(result.current.state).toBe("timeout");
    const before = invoke.mock.calls.length;

    let phase: unknown;
    await act(async () => {
      phase = await result.current.checkNow();
    });
    expect(phase).toBe("pending");
    expect(invoke).toHaveBeenCalledTimes(before + 1);
    expect(result.current.state).toBe("timeout");
    await advance(10 * MINUTE);
    expect(invoke).toHaveBeenCalledTimes(before + 1);
  });

  it("intervalo mínimo entre cliques e confirmação pelo clique", async () => {
    const { result } = setup();
    await advance(15 * MINUTE);
    const before = invoke.mock.calls.length;
    await act(async () => {
      await result.current.checkNow();
    });
    expect(result.current.coolingDown).toBe(true);
    await act(async () => {
      expect(await result.current.checkNow()).toBeNull(); // clique repetido: ignorado
    });
    expect(invoke).toHaveBeenCalledTimes(before + 1);

    await advance(5 * SECOND);
    expect(result.current.coolingDown).toBe(false);
    invoke.mockResolvedValueOnce({ data: { status: "confirmed", asaas_status: "CONFIRMED" }, error: null });
    await act(async () => {
      await result.current.checkNow();
    });
    expect(result.current.state).toBe("confirmed");
  });

  it("PIX vencido: o clique ainda reconhece pagamento atrasado", async () => {
    invoke.mockResolvedValueOnce({ data: { status: "overdue", asaas_status: "OVERDUE" }, error: null });
    const { result } = setup();
    await advance(0);
    expect(result.current.state).toBe("expired");
    invoke.mockResolvedValueOnce({ data: { status: "confirmed", asaas_status: "RECEIVED" }, error: null });
    await act(async () => {
      await result.current.checkNow();
    });
    expect(result.current.state).toBe("confirmed");
  });
});
