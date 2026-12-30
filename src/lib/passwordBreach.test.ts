import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

// O setup global substitui este módulo por um mock (para nenhum teste de tela chamar a internet);
// aqui testamos a implementação real.
vi.unmock("@/lib/passwordBreach");
const { isPasswordBreached, PWNED_RANGE_URL } = await vi.importActual<typeof import("./passwordBreach")>("./passwordBreach");

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex").toUpperCase();
const textResponse = (body: string, ok = true) => ({ ok, text: async () => body }) as unknown as Response;

describe("isPasswordBreached", () => {
  const password = "senha123";
  const hash = sha1(password);
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);

  it("envia só os 5 primeiros caracteres do hash, nunca a senha", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(textResponse("0000000000000000000000000000000000A:1"));
    await isPasswordBreached(password, { fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${PWNED_RANGE_URL}${prefix}`);
    expect(String(url)).not.toContain(password);
    expect(String(url)).not.toContain(suffix);
    expect(init.headers).toEqual({ "Add-Padding": "true" });
  });

  it("true quando o restante do hash aparece com contagem > 0", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(textResponse(`AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:3\r\n${suffix}:42\r\n`));
    await expect(isPasswordBreached(password, { fetchImpl })).resolves.toBe(true);
  });

  it("false quando não aparece, ou aparece só como linha de preenchimento (contagem 0)", async () => {
    const notListed = vi.fn().mockResolvedValue(textResponse("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:3"));
    await expect(isPasswordBreached(password, { fetchImpl: notListed })).resolves.toBe(false);
    const padding = vi.fn().mockResolvedValue(textResponse(`${suffix}:0`));
    await expect(isPasswordBreached(password, { fetchImpl: padding })).resolves.toBe(false);
  });

  it("null (não bloqueia) em erro de rede, resposta de erro ou senha vazia", async () => {
    await expect(isPasswordBreached(password, { fetchImpl: vi.fn().mockRejectedValue(new TypeError("offline")) })).resolves.toBeNull();
    await expect(isPasswordBreached(password, { fetchImpl: vi.fn().mockResolvedValue(textResponse("", false)) })).resolves.toBeNull();
    await expect(isPasswordBreached("", { fetchImpl: vi.fn() })).resolves.toBeNull();
  });

  it("null quando a API demora mais que o limite", async () => {
    const hanging = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }));
    await expect(isPasswordBreached(password, { fetchImpl: hanging as unknown as typeof fetch, timeoutMs: 10 })).resolves.toBeNull();
  });
});
