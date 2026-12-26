import { describe, expect, it } from "vitest";
import {
  PAYMENT_POLL_GRACE_AFTER_MOUNT_MS,
  PAYMENT_POLL_MAX_ATTEMPTS,
  PAYMENT_POLL_WINDOW_MS,
  nextPollDelay,
  pollingWindow,
} from "./payment-polling";

const MINUTE = 60_000;

describe("nextPollDelay — intervalo progressivo", () => {
  it("5 s nos 2 primeiros minutos, 10 s até o 5º, 15 s depois", () => {
    expect(nextPollDelay(0)).toBe(5_000);
    expect(nextPollDelay(2 * MINUTE - 1)).toBe(5_000);
    expect(nextPollDelay(2 * MINUTE)).toBe(10_000);
    expect(nextPollDelay(5 * MINUTE - 1)).toBe(10_000);
    expect(nextPollDelay(5 * MINUTE)).toBe(15_000);
    expect(nextPollDelay(60 * MINUTE)).toBe(15_000);
  });

  it("15 min cabem com folga no teto de tentativas", () => {
    let elapsed = 0;
    let checks = 1;
    while (elapsed < PAYMENT_POLL_WINDOW_MS) {
      elapsed += nextPollDelay(elapsed);
      checks += 1;
    }
    expect(checks).toBeLessThan(PAYMENT_POLL_MAX_ATTEMPTS);
  });
});

describe("pollingWindow — 15 min da criação do pedido ou da abertura da página", () => {
  const mountedAt = Date.parse("2026-12-22T12:00:00Z");

  it("sem created_at: 15 min a partir de agora", () => {
    expect(pollingWindow({ mountedAt })).toEqual({ start: mountedAt, deadline: mountedAt + PAYMENT_POLL_WINDOW_MS });
  });

  it("com created_at: 15 min a partir da criação", () => {
    const createdAt = mountedAt - 3 * MINUTE;
    expect(pollingWindow({ createdAt, mountedAt })).toEqual({ start: createdAt, deadline: createdAt + PAYMENT_POLL_WINDOW_MS });
  });

  it("pedido antigo: ainda verifica por 1 min depois de abrir", () => {
    const createdAt = mountedAt - 2 * 60 * MINUTE;
    expect(pollingWindow({ createdAt, mountedAt }).deadline).toBe(mountedAt + PAYMENT_POLL_GRACE_AFTER_MOUNT_MS);
  });

  it("created_at no futuro (relógio do aparelho atrasado) ou inválido: usa a abertura da página", () => {
    expect(pollingWindow({ createdAt: mountedAt + 5 * MINUTE, mountedAt }).start).toBe(mountedAt);
    expect(pollingWindow({ createdAt: Number.NaN, mountedAt }).start).toBe(mountedAt);
  });
});
