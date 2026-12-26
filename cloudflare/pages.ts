/**
 * Utilitários das Cloudflare Pages Functions (pasta functions/).
 *
 * Tipos mínimos do contexto, para não depender de @cloudflare/workers-types: o Cloudflare passa
 * um EventContext completo, aqui só descrevemos o que usamos.
 */

/** Variáveis de ambiente das Functions (Settings → Variables and Secrets, ambiente Production). */
export interface PagesEnv {
  VITE_SUPABASE_URL?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  [key: string]: unknown;
}

export interface PagesContext<Param extends string = string> {
  request: Request;
  env: PagesEnv;
  params: Partial<Record<Param, string | string[]>>;
  /** Segue para o próximo handler — aqui, os arquivos estáticos (SPA). */
  next: (input?: Request | string, init?: RequestInit) => Promise<Response>;
}

/** URL e chave pública (anon) do Supabase — mesmos nomes aceitos pelas funções da Vercel (api/). */
export function supabaseEnv(env: PagesEnv | undefined): { url?: string; key?: string } {
  const pick = (...names: (keyof PagesEnv)[]) => {
    for (const name of names) {
      const value = env?.[name];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return undefined;
  };
  return {
    url: pick("VITE_SUPABASE_URL", "SUPABASE_URL"),
    key: pick("VITE_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY"),
  };
}

/** Rastreadores de prévia de link (não executam JavaScript). Mesma lista do vercel.json. */
export const PREVIEW_CRAWLERS = [
  "WhatsApp",
  "facebookexternalhit",
  "Facebot",
  "Twitterbot",
  "TelegramBot",
  "LinkedInBot",
  "Discordbot",
  "Slackbot",
  "Google-InspectionTool",
] as const;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const CRAWLER_RE = new RegExp(`(?:${PREVIEW_CRAWLERS.map(escapeRegExp).join("|")})`, "i");

export function isPreviewCrawler(userAgent: string | null | undefined): boolean {
  return !!userAgent && CRAWLER_RE.test(userAgent);
}

/**
 * Cabeçalhos de segurança do site. Os mesmos de public/_headers — que o Cloudflare NÃO aplica
 * às respostas geradas pelas Functions, por isso elas os repetem.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
};

/** Acrescenta um valor ao Vary sem duplicar. */
export function appendVary(current: string | null, value: string): string {
  const parts = (current ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.some((part) => part === "*" || part.toLowerCase() === value.toLowerCase())) return parts.join(", ");
  return [...parts, value].join(", ");
}

/** Cópia da resposta com cabeçalhos extras (respostas do next() têm cabeçalhos imutáveis). */
export function withHeaders(response: Response, headers: Record<string, string>): Response {
  const copy = new Response(response.body, response);
  for (const [name, value] of Object.entries(headers)) copy.headers.set(name, value);
  return copy;
}
