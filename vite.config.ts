import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

/**
 * Vercel Web Analytics só existe nos deploys da Vercel (script em /_vercel/insights). Em outros
 * hosts — Cloudflare Pages, preview da Lovable — o componente nem é montado, para não gerar 404
 * nem erro de MIME no console. VITE_VERCEL_ANALYTICS=true|false força o valor; sem ela, liga
 * quando o build roda na Vercel (a Vercel define VERCEL=1 no build).
 */
function vercelAnalyticsFlag(env: Record<string, string>): "true" | "false" {
  const explicit = env.VITE_VERCEL_ANALYTICS?.trim().toLowerCase();
  if (explicit === "true" || explicit === "false") return explicit;
  return env.VERCEL === "1" ? "true" : "false";
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    server: {
      host: "::",
      port: 8080,
      hmr: {
        overlay: false,
      },
    },
    define: {
      "import.meta.env.VITE_VERCEL_ANALYTICS": JSON.stringify(vercelAnalyticsFlag(env)),
    },
    plugins: [react(), mode === "development" && componentTagger()].filter(Boolean),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
});
