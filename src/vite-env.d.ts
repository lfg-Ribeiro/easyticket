/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** ID de métrica do Google Analytics 4 (ex.: "G-ABC123XYZ"). Opcional: sem ele o GA4 fica desligado. */
  readonly VITE_GA_MEASUREMENT_ID?: string;
  /**
   * "true" só em builds na Vercel (vite.config.ts: VERCEL=1, ou VITE_VERCEL_ANALYTICS explícita).
   * Fora da Vercel (Cloudflare Pages, Lovable) o Vercel Web Analytics não é montado.
   */
  readonly VITE_VERCEL_ANALYTICS?: string;
}
