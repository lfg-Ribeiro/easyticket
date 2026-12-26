// Regras do polling de confirmação do PIX na tela pós-compra (PurchaseSuccess).
//
// Antes: check-payment-status a cada 5 s, para sempre (aba aberta = chamadas infinitas à Edge
// Function e ao Asaas). Agora:
//   * janela limitada: 15 min a partir da criação do pedido (o PIX vence em 15 min — ver
//     create-pix-payment e cleanup_expired_orders) ou da abertura da página, com pelo menos
//     1 min depois de abrir (quem volta do app do banco no fim do prazo ainda é atendido);
//   * intervalo progressivo: 5 s nos 2 primeiros minutos, 10 s até o 5º, 15 s depois;
//   * teto de tentativas (segurança extra além da janela);
//   * pausa com a aba escondida e confere na hora quando ela volta.

export const PAYMENT_POLL_WINDOW_MS = 15 * 60_000;
export const PAYMENT_POLL_GRACE_AFTER_MOUNT_MS = 60_000;
export const PAYMENT_POLL_MAX_ATTEMPTS = 100;
/** Intervalo mínimo entre cliques em "Verificar pagamento agora". */
export const PAYMENT_MANUAL_CHECK_COOLDOWN_MS = 5_000;

/** Espera até a próxima verificação, pelo tempo desde o início da janela. */
export function nextPollDelay(elapsedMs: number): number {
  if (elapsedMs < 2 * 60_000) return 5_000;
  if (elapsedMs < 5 * 60_000) return 10_000;
  return 15_000;
}

/** Início e fim da janela de verificação automática (epoch ms). */
export function pollingWindow({ createdAt, mountedAt }: { createdAt?: number | null; mountedAt: number }) {
  const validCreatedAt = typeof createdAt === "number" && Number.isFinite(createdAt) && createdAt <= mountedAt ? createdAt : null;
  const start = validCreatedAt ?? mountedAt;
  const deadline = Math.max(start + PAYMENT_POLL_WINDOW_MS, mountedAt + PAYMENT_POLL_GRACE_AFTER_MOUNT_MS);
  return { start, deadline };
}
