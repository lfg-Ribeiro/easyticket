import { describe, expect, it } from "vitest";
import {
  MAX_SLUG_LENGTH,
  finalizeSlug,
  getEventPath,
  getEventPublicUrl,
  isUuid,
  sanitizeSlugInput,
  slugPreview,
  slugifyTitle,
} from "./eventUrl";

const UUID = "123e4567-e89b-12d3-a456-426614174000";

describe("getEventPath", () => {
  it("usa o slug quando existe e cai para o id (links antigos continuam válidos)", () => {
    expect(getEventPath({ id: UUID, slug: "pul_pari_ursanos" })).toBe("/event/pul_pari_ursanos");
    expect(getEventPath({ id: UUID, slug: null })).toBe(`/event/${UUID}`);
    expect(getEventPath({ id: UUID, slug: "" })).toBe(`/event/${UUID}`);
    expect(getEventPath({ id: UUID })).toBe(`/event/${UUID}`);
  });

  it("URL pública completa", () => {
    expect(getEventPublicUrl({ id: UUID, slug: "pul_pari_ursanos" }, "https://www.easyticket.dev.br")).toBe(
      "https://www.easyticket.dev.br/event/pul_pari_ursanos",
    );
  });

  it("isUuid reconhece UUID (qualquer caixa) e não confunde slug", () => {
    expect(isUuid(UUID)).toBe(true);
    expect(isUuid(UUID.toUpperCase())).toBe(true);
    expect(isUuid("pul_pari_ursanos")).toBe(false);
    expect(isUuid("e1")).toBe(false);
  });
});

describe("sanitizeSlugInput (digitação ao vivo)", () => {
  it.each([
    ["Pul Pari Ursanos", "pul_pari_ursanos"],
    ["PUL_PARI", "pul_pari"],
    ["Atlética Eng. Civil", "atletica_eng_civil"],
    ["São João", "sao_joao"],
    ["a  b", "a_b"],
    ["a--b", "a-b"],
    ["a_-b", "a_b"],
    ["ação/reação!", "acao_reacao_"],
    ["ø ł đ æ œ ß", "o_l_d_ae_oe_ss"],
  ])("%s -> %s", (input, expected) => {
    expect(sanitizeSlugInput(input)).toBe(expected);
  });

  it("não apara o final: dá para digitar '_' antes da próxima palavra", () => {
    expect(sanitizeSlugInput("pul_")).toBe("pul_");
    expect(sanitizeSlugInput("pul ")).toBe("pul_");
  });

  it("remove separadores do começo e limita o tamanho", () => {
    expect(sanitizeSlugInput("__-abc")).toBe("abc");
    expect(sanitizeSlugInput("a".repeat(200))).toHaveLength(MAX_SLUG_LENGTH);
    expect(sanitizeSlugInput("")).toBe("");
  });
});

describe("finalizeSlug / slugifyTitle (mesmas regras do banco: slugify_event_title)", () => {
  it.each([
    ["Pul Pari Ursanos", "pul_pari_ursanos"],
    ["Atlética Engenharia — Calourada 2026!", "atletica_engenharia_calourada_2026"],
    ["São João: Edição Especial", "sao_joao_edicao_especial"],
    ["Ação & Reação", "acao_reacao"],
    ["Pão de Açúcar Çà Ñandú", "pao_de_acucar_ca_nandu"],
    ["  --Foo__Bar--  ", "foo_bar"],
    ["a-b", "a-b"],
    ["a - b", "a_b"],
    ["Festival 2026 (Verão)", "festival_2026_verao"],
    ["!!!", ""],
    ["", ""],
  ])("%s -> %s", (input, expected) => {
    expect(finalizeSlug(input)).toBe(expected);
    expect(slugifyTitle(input)).toBe(expected);
  });

  it("título longo: no máximo 80 caracteres e sem separador no fim", () => {
    const slug = slugifyTitle("palavra ".repeat(40));
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
    expect(slug).not.toMatch(/[_-]$/);
  });

  it("é idempotente", () => {
    const once = slugifyTitle("Atlética Eng. Civil 2026");
    expect(slugifyTitle(once)).toBe(once);
  });

  it("prévia do endereço", () => {
    expect(slugPreview("pul_pari_ursanos")).toBe("easyticket.dev.br/event/pul_pari_ursanos");
  });
});
