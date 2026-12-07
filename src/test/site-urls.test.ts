import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as shared from "../../supabase/functions/_shared/siteUrls";
import * as firstAccess from "../../supabase/functions/_shared/firstAccess";
import { AUTH_URL, PRODUCTION_ORIGIN, TICKETS_URL } from "@/lib/siteUrls";
import { buildReferralLink } from "@/lib/referral";
import { buildEventUrl } from "@/lib/purchase";

const root = process.cwd();
const walk = (dir: string, out: string[] = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.includes(".test.")) out.push(full);
  }
  return out;
};
const sources = [...walk(path.join(root, "supabase/functions")), ...walk(path.join(root, "src")), ...walk(path.join(root, "api"))].map(
  (file) => ({ file: path.relative(root, file), src: fs.readFileSync(file, "utf8") }),
);

describe("links oficiais (nada de vercel.app / origem dinâmica)", () => {
  it("front e e-mails usam o mesmo domínio fixo", () => {
    expect(PRODUCTION_ORIGIN).toBe("https://www.easyticket.dev.br");
    expect(shared.SITE_URL).toBe(PRODUCTION_ORIGIN);
    expect(shared.TICKETS_URL).toBe(`${PRODUCTION_ORIGIN}/tickets`);
    expect(shared.AUTH_URL).toBe(`${PRODUCTION_ORIGIN}/auth`);
    expect(TICKETS_URL).toBe(shared.TICKETS_URL);
    expect(AUTH_URL).toBe(shared.AUTH_URL);
  });

  it("nenhum arquivo aponta para *.vercel.app nem monta links com SITE_URL/VERCEL_URL do ambiente", () => {
    const offenders = sources.filter(
      ({ src }) => /\.vercel\.app/.test(src) || /env\.(get\()?["']?(SITE_URL|VERCEL_URL|PUBLIC_SITE_URL)/.test(src),
    );
    expect(offenders.map((o) => o.file)).toEqual([]);
  });

  it("e-mails nunca montam link a partir do SUPABASE_URL ou de window.location", () => {
    const fnSources = sources.filter((s) => s.file.startsWith("supabase/functions"));
    expect(fnSources.filter(({ src }) => /SUPABASE_URL"\)\??\.replace/.test(src)).map((s) => s.file)).toEqual([]);
  });

  it("links compartilhados usam o domínio oficial mesmo fora de produção", () => {
    expect(buildReferralLink("festa", "atletica")).toBe("https://www.easyticket.dev.br/event/festa?ref=atletica");
    expect(buildEventUrl("festa")).toBe("https://www.easyticket.dev.br/event/festa");
  });

  // Os e-mails de confirmação trazem o bloco de acesso à conta (renderAccountAccessBlock, que
  // linka para /auth no domínio oficial) e só linkam URLs absolutas do domínio oficial.
  it.each(["asaas-webhook", "check-payment-status", "create-card-payment"])(
    "%s: e-mail de confirmação usa o bloco de acesso e só linka o domínio oficial",
    (fn) => {
      const src = fs.readFileSync(path.join(root, `supabase/functions/${fn}/index.ts`), "utf8");
      expect(src).toContain("renderAccountAccessBlock(");
      const absoluteHrefs = [...src.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
      expect(absoluteHrefs.filter((href) => !href.startsWith(`${PRODUCTION_ORIGIN}/`))).toEqual([]);
    },
  );

  it.each(["check-payment-status", "create-card-payment"])("%s: botão do e-mail leva a /tickets", (fn) => {
    const src = fs.readFileSync(path.join(root, `supabase/functions/${fn}/index.ts`), "utf8");
    expect(src).toMatch(/href="(\$\{TICKETS_URL\}|https:\/\/www\.easyticket\.dev\.br\/tickets)"/);
  });

  it("bloco de acesso à conta aponta para /auth no domínio oficial", () => {
    expect(firstAccess.AUTH_URL).toBe(shared.AUTH_URL);
    expect(firstAccess.TICKETS_URL).toBe(shared.TICKETS_URL);
    expect(firstAccess.renderAccountAccessBlock({ isNewUser: false, tempPassword: null })).toContain(
      `href="${shared.AUTH_URL}"`,
    );
  });
});
