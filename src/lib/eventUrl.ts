/**
 * Links de evento: /event/pul_pari_ursanos (slug) e /event/<uuid> (links antigos, sempre válidos).
 * As regras de normalização espelham public.slugify_event_title() da migration
 * 20261202120000_add_event_slug.sql — manter as duas em sincronia.
 */

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID_REGEX.test(value);

export const MAX_SLUG_LENGTH = 80;
export const MIN_SLUG_LENGTH = 3;
/** Domínio exibido na prévia do link. */
export const PUBLIC_HOST = "easyticket.dev.br";

/** Caminho público do evento: o slug quando existe, senão o id (compatível com os links antigos). */
export function getEventPath(event: { id: string; slug?: string | null }): string {
  return `/event/${event.slug || event.id}`;
}

/** URL completa do evento (para copiar/compartilhar). */
export function getEventPublicUrl(event: { id: string; slug?: string | null }, origin: string): string {
  return `${origin}${getEventPath(event)}`;
}

const TRANSLITERATE: Record<string, string> = { ø: "o", ł: "l", đ: "d", æ: "ae", œ: "oe", ß: "ss" };

/**
 * Sanitização "ao vivo" enquanto a pessoa digita: minúsculas, sem acentos, só [a-z0-9_-],
 * sequências inválidas viram "_" e separadores repetidos são colapsados.
 * Não apara o final: senão não seria possível digitar "_" no fim para continuar a palavra.
 */
export function sanitizeSlugInput(value: string): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[øłđæœß]/g, (char) => TRANSLITERATE[char] ?? char)
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/_{2,}/g, "_")
    .replace(/-{2,}/g, "-")
    .replace(/[_-]{2,}/g, "_")
    .replace(/^[_-]+/, "")
    .slice(0, MAX_SLUG_LENGTH);
}

/** Versão final (ao salvar): também sem separadores no começo e no fim. */
export function finalizeSlug(value: string): string {
  return sanitizeSlugInput(value).replace(/[_-]+$/, "");
}

/** Slug sugerido para um título — o mesmo que o banco geraria. */
export const slugifyTitle = (title: string) => finalizeSlug(title);

/** "easyticket.dev.br/event/pul_pari_ursanos" */
export const slugPreview = (slug: string) => `${PUBLIC_HOST}/event/${slug}`;
