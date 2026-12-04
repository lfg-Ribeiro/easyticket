/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** ID de métrica do Google Analytics 4 (ex.: "G-ABC123XYZ"). Opcional: sem ele o GA4 fica desligado. */
  readonly VITE_GA_MEASUREMENT_ID?: string;
}
