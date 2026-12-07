import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  customerNeedsUpdate,
  ensureCustomerSilenced,
  getOrCreateSilentCustomer,
  normalizeBrPhone,
} from "../../supabase/functions/_shared/asaasCustomer";

type Call = { url: string; method: string; body: Record<string, unknown> | null };

/** fetch falso do Asaas: responde por rota e guarda as chamadas */
function asaas(routes: Record<string, (body: Record<string, unknown> | null) => [number, unknown]>) {
  const calls: Call[] = [];
  const impl = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, method, body });
    const key = `${method} ${url.replace("https://api.test/v3", "")}`;
    const handler = routes[key] ?? routes[`${method} ${url.replace("https://api.test/v3", "").split("?")[0]}`];
    const [status, data] = handler ? handler(body) : [404, { errors: [{ description: `sem rota ${key}` }] }];
    return { ok: status < 300, status, json: async () => data } as Response;
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

const base = { baseUrl: "https://api.test/v3", apiKey: "key", cpf: "529.982.247-25", name: "Ana Souza" };

describe("getOrCreateSilentCustomer", () => {
  it("cliente novo: POST com notificationDisabled: true e telefone/e-mail reais", async () => {
    const api = asaas({
      "GET /customers?cpfCnpj=52998224725": () => [200, { data: [] }],
      "POST /customers": (b) => [200, { id: "cus_new", ...b }],
    });
    const r = await getOrCreateSilentCustomer({ ...base, email: "ana@x.com", mobilePhone: "+55 (45) 92002-5315", fetchImpl: api.impl });
    expect(r).toEqual({ ok: true, id: "cus_new", mobilePhone: "45920025315", email: "ana@x.com" });
    expect(api.calls[1].body).toMatchObject({ notificationDisabled: true, mobilePhone: "45920025315", email: "ana@x.com", cpfCnpj: "52998224725" });
  });

  it("cliente existente NÃO silenciado: PUT com notificationDisabled: true antes de devolver o id", async () => {
    const api = asaas({
      "GET /customers?cpfCnpj=52998224725": () => [200, { data: [{ id: "cus_1", notificationDisabled: false, mobilePhone: "45920025315", email: "ana@x.com" }] }],
      "PUT /customers/cus_1": (b) => [200, { id: "cus_1", ...b }],
    });
    const r = await getOrCreateSilentCustomer({ ...base, email: "ana@x.com", mobilePhone: "45920025315", fetchImpl: api.impl });
    expect(r.ok && r.id).toBe("cus_1");
    expect(api.calls.map((c) => c.method)).toEqual(["GET", "PUT"]);
    expect(api.calls[1].body).toMatchObject({ notificationDisabled: true });
  });

  it("silenciado mas com telefone novo: PUT reforçando notificationDisabled e o telefone novo", async () => {
    const api = asaas({
      "GET /customers?cpfCnpj=52998224725": () => [200, { data: [{ id: "cus_1", notificationDisabled: true, mobilePhone: "11999999999", email: "ana@x.com" }] }],
      "PUT /customers/cus_1": (b) => [200, { id: "cus_1", ...b }],
    });
    const r = await getOrCreateSilentCustomer({ ...base, email: "ana@x.com", mobilePhone: "45 92002-5315", fetchImpl: api.impl });
    expect(api.calls[1]).toMatchObject({ method: "PUT", body: { notificationDisabled: true, mobilePhone: "45920025315" } });
    expect(r.ok && r.mobilePhone).toBe("45920025315");
  });

  it("silenciado mas com e-mail novo: PUT", async () => {
    const api = asaas({
      "GET /customers?cpfCnpj=52998224725": () => [200, { data: [{ id: "cus_1", notificationDisabled: true, mobilePhone: "45920025315", email: "velho@x.com" }] }],
      "PUT /customers/cus_1": (b) => [200, { id: "cus_1", ...b }],
    });
    await getOrCreateSilentCustomer({ ...base, email: "Novo@x.com", mobilePhone: "45920025315", fetchImpl: api.impl });
    expect(api.calls[1]).toMatchObject({ method: "PUT", body: { notificationDisabled: true, email: "Novo@x.com" } });
  });

  it("já silenciado e com os mesmos dados: não faz PUT; devolve o contato cadastrado se o atual faltar", async () => {
    const api = asaas({
      "GET /customers?cpfCnpj=52998224725": () => [200, { data: [{ id: "cus_1", notificationDisabled: true, mobilePhone: "45920025315", email: "ANA@x.com" }] }],
    });
    const r = await getOrCreateSilentCustomer({ ...base, email: "ana@x.com", fetchImpl: api.impl });
    expect(api.calls).toHaveLength(1);
    expect(r).toEqual({ ok: true, id: "cus_1", mobilePhone: "45920025315", email: "ana@x.com" });
  });

  it("CPF com cadastros duplicados: silencia todos", async () => {
    const api = asaas({
      "GET /customers?cpfCnpj=52998224725": () => [
        200,
        { data: [{ id: "cus_1", notificationDisabled: true, mobilePhone: "45920025315" }, { id: "cus_2", notificationDisabled: false }, { id: "cus_3", deleted: true }] },
      ],
      "PUT /customers/cus_2": (b) => [200, { id: "cus_2", ...b }],
    });
    await getOrCreateSilentCustomer({ ...base, mobilePhone: "45920025315", fetchImpl: api.impl });
    expect(api.calls.filter((c) => c.method === "PUT")).toEqual([{ url: "https://api.test/v3/customers/cus_2", method: "PUT", body: { notificationDisabled: true } }]);
  });

  it("se o Asaas não desligar as notificações, bloqueia a cobrança", async () => {
    const api = asaas({
      "GET /customers?cpfCnpj=52998224725": () => [200, { data: [{ id: "cus_1", notificationDisabled: false }] }],
      "PUT /customers/cus_1": () => [200, { id: "cus_1", notificationDisabled: false }],
    });
    const r = await getOrCreateSilentCustomer({ ...base, fetchImpl: api.impl });
    expect(r.ok).toBe(false);
  });

  it("erro no PUT bloqueia a cobrança", async () => {
    const api = asaas({
      "GET /customers?cpfCnpj=52998224725": () => [200, { data: [{ id: "cus_1", notificationDisabled: false }] }],
      "PUT /customers/cus_1": () => [400, { errors: [{ description: "telefone inválido" }] }],
    });
    expect(await getOrCreateSilentCustomer({ ...base, fetchImpl: api.impl })).toMatchObject({ ok: false, message: "telefone inválido" });
  });
});

describe("ensureCustomerSilenced", () => {
  it("já silenciado: só confere", async () => {
    const api = asaas({ "GET /customers/cus_1": () => [200, { id: "cus_1", notificationDisabled: true }] });
    expect(await ensureCustomerSilenced({ baseUrl: base.baseUrl, apiKey: "k", customerId: "cus_1", fetchImpl: api.impl })).toBe(true);
    expect(api.calls).toHaveLength(1);
  });

  it("voltou a ficar ativo (ex.: depois do cartão): PUT notificationDisabled: true", async () => {
    const api = asaas({
      "GET /customers/cus_1": () => [200, { id: "cus_1", notificationDisabled: false }],
      "PUT /customers/cus_1": (b) => [200, { id: "cus_1", ...b }],
    });
    expect(await ensureCustomerSilenced({ baseUrl: base.baseUrl, apiKey: "k", customerId: "cus_1", fetchImpl: api.impl })).toBe(true);
    expect(api.calls[1]).toMatchObject({ method: "PUT", body: { notificationDisabled: true } });
  });

  it("nunca lança", async () => {
    const failing = vi.fn(async () => {
      throw new Error("rede");
    }) as unknown as typeof fetch;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await ensureCustomerSilenced({ baseUrl: base.baseUrl, apiKey: "k", customerId: "cus_1", fetchImpl: failing })).toBe(false);
  });
});

describe("utilitários", () => {
  it("normalizeBrPhone", () => {
    expect(normalizeBrPhone("(45) 92002-5315")).toBe("45920025315");
    expect(normalizeBrPhone("+55 45 92002-5315")).toBe("45920025315");
    expect(normalizeBrPhone("4532221111")).toBe("4532221111");
    expect(normalizeBrPhone("123")).toBe("");
    expect(normalizeBrPhone(null)).toBe("");
  });

  it("customerNeedsUpdate", () => {
    expect(customerNeedsUpdate({ notificationDisabled: true, mobilePhone: "45920025315", email: "a@x.com" }, "45920025315", "A@x.com")).toBe(false);
    expect(customerNeedsUpdate({ notificationDisabled: undefined }, "", null)).toBe(true);
  });
});

describe("Edge Functions de cobrança (auditoria do código)", () => {
  const read = (fn: string) => fs.readFileSync(path.resolve(process.cwd(), `supabase/functions/${fn}/index.ts`), "utf8");

  it.each(["create-card-payment", "create-pix-payment"])("%s: cliente silenciado com telefone real + notificationDisabled no POST /payments", (fn) => {
    const src = read(fn);
    expect(src).toMatch(/getOrCreateSilentCustomer\(\{[\s\S]*?mobilePhone:/);
    const paymentCall = src.slice(src.indexOf("/payments`"), src.indexOf("/payments`") + 1500);
    expect(paymentCall).toContain("notificationDisabled: true");
    expect(src).toContain("ensureCustomerSilenced(");
  });

  it("cartão: creditCardHolderInfo usa o telefone do cliente silenciado (nada de telefone fixo)", () => {
    const src = read("create-card-payment");
    expect(src).not.toContain("11999999999");
    expect(src).toMatch(/phone: holderPhone/);
    expect(src).toMatch(/holderPhone = customerResult\.mobilePhone/);
  });

  it("nenhuma outra função cria cobrança no Asaas (POST /payments)", () => {
    const dir = path.resolve(process.cwd(), "supabase/functions");
    const creators = fs
      .readdirSync(dir)
      .filter((d) => fs.existsSync(path.join(dir, d, "index.ts")))
      .filter((d) => /\/payments`,\s*\{[\s\S]{0,80}method:\s*"POST"/.test(fs.readFileSync(path.join(dir, d, "index.ts"), "utf8")));
    expect(creators.sort()).toEqual(["create-card-payment", "create-pix-payment"]);
  });
});
