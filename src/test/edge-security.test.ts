import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  allowByRateLimit,
  buyerMatchesOrder,
  escapeHtml,
  isPaidAsaasStatus,
  maskEmail,
  paymentBelongsToOrder,
  randomHex,
  sanitizeDisplayName,
  timingSafeEqual,
} from "../../supabase/functions/_shared/security";

// Patch B de segurança: utilitários compartilhados + travas nas Edge Functions.
describe("_shared/security", () => {
  it("escapeHtml neutraliza tags e aspas (nome/título em e-mail)", () => {
    expect(escapeHtml('<a href="x">Oi</a> & \'tchau\'')).toBe("&lt;a href=&quot;x&quot;&gt;Oi&lt;/a&gt; &amp; &#39;tchau&#39;");
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(3)).toBe("3");
  });

  it("sanitizeDisplayName tira tags e controle e limita o tamanho", () => {
    expect(sanitizeDisplayName("  Ana <b>Souza</b>\n\t ")).toBe("Ana b Souza /b");
    expect(sanitizeDisplayName("x".repeat(300))).toHaveLength(100);
    expect(sanitizeDisplayName(undefined)).toBe("");
  });

  it("maskEmail nunca devolve o e-mail inteiro", () => {
    expect(maskEmail("joaozinho@gmail.com")).toBe("jo***@gmail.com");
    expect(maskEmail("a@b.com")).toBe("a***@b.com");
    expect(maskEmail("sem-arroba")).toBe("***");
    expect(maskEmail("")).toBe("");
  });

  it("timingSafeEqual compara segredos", () => {
    expect(timingSafeEqual("token-123", "token-123")).toBe(true);
    expect(timingSafeEqual("token-123", "token-124")).toBe(false);
    expect(timingSafeEqual("token", "token-123")).toBe(false);
    expect(timingSafeEqual("", "x")).toBe(false);
  });

  it("isPaidAsaasStatus: só status de dinheiro recebido", () => {
    for (const s of ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"]) expect(isPaidAsaasStatus(s)).toBe(true);
    for (const s of ["PENDING", "OVERDUE", "REFUNDED", "", undefined]) expect(isPaidAsaasStatus(s)).toBe(false);
  });

  it("paymentBelongsToOrder: a cobrança precisa apontar para o mesmo pedido", () => {
    expect(paymentBelongsToOrder({ externalReference: "order-1" }, "order-1")).toBe(true);
    expect(paymentBelongsToOrder({ externalReference: "order-2" }, "order-1")).toBe(false);
    expect(paymentBelongsToOrder({ externalReference: null }, "order-1")).toBe(false);
    expect(paymentBelongsToOrder({}, "")).toBe(false);
    expect(paymentBelongsToOrder(null, "order-1")).toBe(false);
  });

  it("buyerMatchesOrder: e-mail (sem diferenciar maiúsculas) e CPF (só dígitos) do pedido", () => {
    const order = { buyer_email: "Ana@Email.com", buyer_cpf: "529.982.247-25" };
    expect(buyerMatchesOrder(order, { email: " ana@email.com ", cpf: "52998224725" })).toBe(true);
    expect(buyerMatchesOrder(order, { email: "ana@email.com", cpf: "111.111.111-11" })).toBe(false);
    expect(buyerMatchesOrder(order, { email: "outra@email.com", cpf: "52998224725" })).toBe(false);
    expect(buyerMatchesOrder(order, { email: "", cpf: "" })).toBe(false);
    expect(buyerMatchesOrder({ buyer_email: "ana@email.com", buyer_cpf: null }, { email: "ana@email.com", cpf: "" })).toBe(true);
    expect(buyerMatchesOrder({ buyer_email: null, buyer_cpf: null }, { email: "x@y.com", cpf: "1" })).toBe(false);
  });

  it("allowByRateLimit: respeita o banco e nunca bloqueia por falha", async () => {
    const rpc = vi.fn();
    rpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(allowByRateLimit({ rpc }, "k", 3, 60)).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith("check_rate_limit", { p_key: "k", p_max: 3, p_window_seconds: 60 });
    rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(allowByRateLimit({ rpc }, "k", 3, 60)).resolves.toBe(false);
    rpc.mockResolvedValueOnce({ data: null, error: { message: "function does not exist" } });
    await expect(allowByRateLimit({ rpc }, "k", 3, 60)).resolves.toBe(true);
    rpc.mockRejectedValueOnce(new Error("offline"));
    await expect(allowByRateLimit({ rpc }, "k", 3, 60)).resolves.toBe(true);
  });

  it("randomHex gera código aleatório em hexadecimal", () => {
    expect(randomHex(4)).toMatch(/^[0-9A-F]{8}$/);
    expect(new Set(Array.from({ length: 500 }, () => randomHex(4))).size).toBe(500);
  });
});

describe("Edge Functions: travas de segurança no código", () => {
  const read = (name: string) => fs.readFileSync(path.resolve(process.cwd(), "supabase/functions", name, "index.ts"), "utf8");

  it("check-payment-status: exige order_id, confere a cobrança e só confirma pedido pendente", () => {
    const src = read("check-payment-status");
    expect(src).toMatch(/if \(!payment_id \|\| !order_id\)/);
    expect(src).toContain("paymentBelongsToOrder(paymentData, order_id)");
    expect(src).toMatch(/\.eq\("payment_status", "pending"\)/);
    expect(src).not.toContain("details: errText");
  });

  it("asaas-webhook: token obrigatório, verificação no Asaas e QR aleatório", () => {
    const src = read("asaas-webhook");
    expect(src).not.toMatch(/if \(expectedSecret\) \{/);
    expect(src).toContain("timingSafeEqual(receivedToken, expectedSecret)");
    expect(src).toContain("status: 401");
    expect(src).toContain("isPaidAsaasStatus(verifiedPayment?.status)");
    expect(src).toContain("paymentBelongsToOrder(verifiedPayment, order.id)");
    expect(src).not.toContain("Date.now().toString(36)");
  });

  it("checkout: só evento publicado e sem revelar se o e-mail já tem conta", () => {
    const src = read("create-checkout");
    expect(src).toContain('select("id, deleted_at, published")');
    expect(src).toContain("!event.published");
    expect(src).not.toMatch(/is_new_user:\s*isNewUser/);
    expect(src).not.toMatch(/guest_user_id:\s*guestUserId/);
    expect(src).toContain("sanitizeDisplayName(payload.buyer_name)");
  });

  it.each(["create-pix-payment", "create-card-payment"])("%s: só o comprador do pedido gera cobrança", (name) => {
    expect(read(name)).toContain("buyerMatchesOrder(");
  });

  it("cartão: conta e ingressos sempre do e-mail do pedido", () => {
    const src = read("create-card-payment");
    expect(src).toContain("email: orderBuyerEmail");
    expect(src).not.toMatch(/getOrCreateGuestAccount\(supabaseAdmin, \{\s*email: customer_email/);
  });

  it("reset de senha: limite de envios e nunca loga o link de recuperação", () => {
    const src = read("send-password-reset");
    expect(src).toContain("allowByRateLimit(");
    expect(src).not.toContain("JSON.stringify(linkData)");
  });

  it("cortesia: PDF só do tipo certo e para o convidado da emissão, com limite", () => {
    const src = read("send-courtesy-ticket");
    expect(src).toContain("courtesyType: body.courtesy_type");
    expect(src).toContain("guestEmail: body.guest_email");
    expect(src).toContain("allowByRateLimit(");
  });

  it.each(["check-payment-status", "asaas-webhook", "create-card-payment"])("%s: e-mail de confirmação escapa nome e evento", (name) => {
    const src = read(name);
    expect(src).not.toMatch(/\$\{order\.buyer_name\}/);
    expect(src).toMatch(/\$\{escapeHtml\(order\.buyer_name\)\}/);
  });

  it.each([
    "check-payment-status",
    "asaas-webhook",
    "create-card-payment",
    "create-checkout",
    "send-password-reset",
    "send-welcome-email",
    "validate-ticket",
  ])("%s: logs sem e-mail completo", (name) => {
    const logs = read(name).match(/console\.(log|warn|error)\([^;]*;/gs) ?? [];
    for (const line of logs) {
      expect(line).not.toMatch(/\$\{(email|buyer_email|customer_email|order\.buyer_email|orderBuyerEmail|normalizedEmail)\}/);
      expect(line).not.toMatch(/,\s*(customer_email|buyer_email|user\.email|order\.buyer_email)\s*[,)]/);
    }
  });
});
