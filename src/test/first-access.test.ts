import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  generateTemporaryPassword,
  getOrCreateGuestAccount,
  renderAccountAccessBlock,
  type GuestAccountAdmin,
} from "../../supabase/functions/_shared/firstAccess";
import * as sharedUrls from "../../supabase/functions/_shared/siteUrls";

type CreateUserInput = Parameters<GuestAccountAdmin["auth"]["admin"]["createUser"]>[0];

describe("Primeiro acesso com senha provisória", () => {
  // Antes: "Easy" + 4 dígitos (10 mil combinações, dava para adivinhar). Agora ~60 bits.
  const TEMP_PASSWORD = /^Easy-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

  it("gera Easy- seguido de 3 blocos de 4 símbolos legíveis (sem 0/O/1/I)", () => {
    for (let index = 0; index < 200; index++) {
      expect(generateTemporaryPassword()).toMatch(TEMP_PASSWORD);
    }
  });

  it("não repete senha (aleatória de verdade)", () => {
    const generated = new Set(Array.from({ length: 2000 }, () => generateTemporaryPassword()));
    expect(generated.size).toBe(2000);
  });

  it("conta existente: reutiliza o usuário, não cria conta e não devolve senha", async () => {
    const createUser = vi.fn();
    const admin: GuestAccountAdmin = {
      auth: { admin: {
        listUsers: async () => ({ data: { users: [{ id: "user-1", email: "Cliente@Email.com" }] }, error: null }),
        createUser,
      } },
    };

    const result = await getOrCreateGuestAccount(admin, {
      email: "cliente@email.com",
      fullName: "Cliente Recorrente",
      cpf: "529.982.247-25",
    });

    expect(result).toEqual({ userId: "user-1", isNewUser: false, tempPassword: null });
    expect(createUser).not.toHaveBeenCalled();
  });

  it("conta nova: cria com CPF/telefone sanitizados e usa a mesma senha gerada no retorno", async () => {
    let createdInput: CreateUserInput | undefined;
    const admin: GuestAccountAdmin = {
      auth: { admin: {
        listUsers: async () => ({ data: { users: [] }, error: null }),
        createUser: async (input) => {
          createdInput = input;
          return { data: { user: { id: "new-user", email: input.email } }, error: null };
        },
      } },
    };

    const result = await getOrCreateGuestAccount(admin, {
      email: "NOVO@EMAIL.COM",
      fullName: "  Novo Comprador  ",
      cpf: "529.982.247-25",
      phone: "(45) 99999-9999",
    });

    expect(result.userId).toBe("new-user");
    expect(result.isNewUser).toBe(true);
    expect(result.tempPassword).toMatch(TEMP_PASSWORD);
    expect(createdInput).toEqual({
      email: "novo@email.com",
      password: result.tempPassword,
      email_confirm: true,
      user_metadata: { full_name: "Novo Comprador", cpf: "52998224725", phone: "45999999999" },
    });
  });

  it("e-mail de conta nova mostra a senha e o botão de login, sem link de recuperação", () => {
    const html = renderAccountAccessBlock({ isNewUser: true, tempPassword: "Easy4829" });
    expect(html).toContain("Easy4829");
    expect(html).toContain('href="https://www.easyticket.dev.br/auth"');
    expect(html).toContain("Acessar meus ingressos");
    expect(html).not.toContain("update-password");
  });

  it("e-mail de conta existente orienta usar a senha cadastrada e não contém senha provisória", () => {
    const html = renderAccountAccessBlock({ isNewUser: false, tempPassword: null });
    expect(html).toContain("Você já possui uma conta no EasyTicket. Acesse usando sua senha cadastrada.");
    expect(html).toContain('href="https://www.easyticket.dev.br/auth"');
    expect(html).not.toMatch(/Easy\d{4}/);
  });
});

describe("URLs oficiais nos e-mails", () => {
  const functionsRoot = path.resolve(process.cwd(), "supabase/functions");
  const read = (name: string) => fs.readFileSync(path.join(functionsRoot, name, "index.ts"), "utf8");

  it.each([
    "asaas-webhook",
    "send-welcome-email",
    "send-password-reset",
    "create-card-payment",
    "check-payment-status",
    "issue-courtesy",
  ])("%s não usa preview/Vercel nem monta link público a partir da URL do backend", (name) => {
    const source = read(name);
    expect(source).not.toContain(".vercel.app");
    expect(source).not.toMatch(/href="\$\{Deno\.env/);
  });

  it("boas-vindas não gera recovery link; recuperação voluntária continua no domínio oficial", () => {
    expect(read("send-welcome-email")).not.toContain("generateLink");
    // o destino vem da constante compartilhada (supabase/functions/_shared/siteUrls.ts)
    expect(read("send-password-reset")).toMatch(/redirectTo:\s*UPDATE_PASSWORD_URL/);
    expect(read("send-password-reset")).toContain('from "../_shared/siteUrls.ts"');
    expect(sharedUrls.UPDATE_PASSWORD_URL).toBe("https://www.easyticket.dev.br/update-password");
  });
});
