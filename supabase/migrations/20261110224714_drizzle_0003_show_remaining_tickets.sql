-- =====================================================================
-- Consolidação do drizzle/ (Bloco 1) — espelho idempotente de
-- drizzle/migrations/0003_add_show_remaining_tickets_to_events.sql (journal: 2026-11-10 22:47:14 UTC).
--
-- Em produção isto JÁ FOI aplicado pelo drizzle-kit (Lovable): lá, rodar de novo não muda nada.
-- =====================================================================
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS show_remaining_tickets boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.events.show_remaining_tickets IS 'When true, public pages show the remaining ticket count for the active batch (scarcity trigger).';
