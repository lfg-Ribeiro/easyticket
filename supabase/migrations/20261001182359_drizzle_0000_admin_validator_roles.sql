-- =====================================================================
-- Consolidação do drizzle/ (Bloco 1) — espelho idempotente de
-- drizzle/migrations/0000_add_admin_validator_roles.sql (journal: 2026-10-01 18:23:59 UTC).
--
-- Em produção isto JÁ FOI aplicado pelo drizzle-kit (Lovable). Este arquivo existe para que
-- supabase/migrations/ seja a fonte única do schema: um banco novo (staging, local, outro
-- projeto) recriado só a partir daqui fica igual ao de produção.
-- Seguro rodar de novo: ADD VALUE IF NOT EXISTS não altera nada quando o valor já existe.
-- (Valores novos de enum só podem ser USADOS na transação seguinte — por isso as policies
--  que usam 'admin' ficam nas migrations seguintes.)
-- =====================================================================
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'admin';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'validator';
