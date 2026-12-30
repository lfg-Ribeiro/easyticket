-- =====================================================================
-- Consolidação do drizzle/ (Bloco 1) — espelho idempotente de
-- drizzle/migrations/0002_organizer_read_only.sql (journal: 2026-11-04 13:03:43 UTC).
--
-- Produtores (papel organizer) viram somente leitura: só admins e a conta master criam,
-- editam ou excluem eventos e lotes.
-- Em produção isto JÁ FOI aplicado pelo drizzle-kit (Lovable): lá, rodar de novo não muda nada.
--
-- activate_batch: a 20261204150000_multi_sector_tickets substituiu esta versão pela "virada
-- de lote por setor". A versão antiga abaixo só é criada enquanto ticket_batches ainda não tem
-- a coluna sector_name (banco novo sendo montado em ordem) — nunca sobrescreve a versão por setor.
-- =====================================================================
DROP POLICY IF EXISTS "Organizers can create events" ON public.events;
DROP POLICY IF EXISTS "Organizers can update own events" ON public.events;
DROP POLICY IF EXISTS "Organizers can delete own events" ON public.events;

DROP POLICY IF EXISTS "Organizers can manage batches" ON public.ticket_batches;
DROP POLICY IF EXISTS "Organizers can view own event batches" ON public.ticket_batches;

CREATE POLICY "Organizers can view own event batches"
ON public.ticket_batches FOR SELECT TO authenticated
USING (public.is_event_organizer(event_id));

-- Só cria se ainda não existir: rodar este espelho de novo não pode desfazer migrations posteriores
-- (20261230170000_security_db_hardening troca o e-mail fixo pelo cargo admin). Em banco novo o efeito
-- é o mesmo de antes: nesta altura da história a regra ainda não existe.
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'ticket_batches' AND policyname = 'Admins manage batches'
  ) THEN
    CREATE POLICY "Admins manage batches"
    ON public.ticket_batches FOR ALL TO authenticated
    USING (public.has_role(auth.uid(), 'admin') OR (auth.jwt() ->> 'email') = 'lribeiro@easyticket.com')
    WITH CHECK (public.has_role(auth.uid(), 'admin') OR (auth.jwt() ->> 'email') = 'lribeiro@easyticket.com');
  END IF;
END $guard$;

DO $outer$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ticket_batches' AND column_name = 'sector_name'
  ) THEN
    EXECUTE $ddl$
CREATE OR REPLACE FUNCTION public.activate_batch(p_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_event_id uuid;
BEGIN
  SELECT event_id INTO v_event_id FROM public.ticket_batches WHERE id = p_batch_id;

  IF v_event_id IS NULL THEN
    RETURN jsonb_build_object('error', 'Lote não encontrado');
  END IF;

  -- Authorization: only admins or the master account
  IF NOT (
    public.has_role(auth.uid(), 'admin')
    OR (auth.jwt() ->> 'email') = 'lribeiro@easyticket.com'
  ) THEN
    RETURN jsonb_build_object('error', 'Não autorizado');
  END IF;

  UPDATE public.ticket_batches SET is_active = false WHERE event_id = v_event_id;
  UPDATE public.ticket_batches SET is_active = true WHERE id = p_batch_id;

  RETURN jsonb_build_object('success', true, 'batch_id', p_batch_id);
END;
$function$
$ddl$;
  END IF;
END
$outer$;
