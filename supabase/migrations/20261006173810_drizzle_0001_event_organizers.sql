-- =====================================================================
-- Consolidação do drizzle/ (Bloco 1) — espelho idempotente de
-- drizzle/migrations/0001_event_organizers.sql (journal: 2026-10-06 17:38:10 UTC).
--
-- Em produção isto JÁ FOI aplicado pelo drizzle-kit (Lovable): lá, rodar de novo não muda nada.
-- Num banco novo, recria exatamente o que a 0001 criou.
--
-- Por que há duas policies dentro de blocos condicionais:
--   * "Organizers can update own events" — a 0002 (20261104130343) remove esta policy logo
--     depois (produtores viram somente leitura). Só é recriada se a 0002 ainda não rodou,
--     para nunca devolver permissão de edição a produtores num banco já migrado.
--   * "Users can view own tickets" — a 20261118_courtesy_tickets redefine esta policy
--     (convidados de cortesia; produtores sem acesso às cortesias 'admin'). Se ela já rodou,
--     a versão dela é a correta e não é sobrescrita.
-- Todo o resto é idempotente por construção (IF NOT EXISTS / DROP IF EXISTS + CREATE com a
-- mesma definição, que nenhuma migration posterior altera).
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.event_organizers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, user_id)
);
GRANT SELECT ON public.event_organizers TO authenticated;
GRANT ALL ON public.event_organizers TO service_role;
ALTER TABLE public.event_organizers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users view own event links" ON public.event_organizers;
CREATE POLICY "Users view own event links" ON public.event_organizers FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

-- Só (re)cria se ainda não foi endurecida: rodar este espelho de novo não pode desfazer a
-- 20261230190000_security_roles_hardening (que marca a função com o comentário security:roles-v1).
-- Em banco novo o efeito é o mesmo de antes.
DO $guard$
BEGIN
  IF coalesce(obj_description('public.is_event_organizer(uuid)'::regprocedure, 'pg_proc'), '') NOT LIKE 'security:roles-v1%' THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.is_event_organizer(_event_id uuid)
       RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
      AS $body$
        SELECT EXISTS (SELECT 1 FROM public.events WHERE id = _event_id AND organizer_id = auth.uid())
            OR EXISTS (SELECT 1 FROM public.event_organizers WHERE event_id = _event_id AND user_id = auth.uid())
            OR public.has_role(auth.uid(), 'admin')
      $body$
    $fn$;
  END IF;
END $guard$;

-- events
DROP POLICY IF EXISTS "Organizers can view all events" ON public.events;
-- Só cria se ainda não existir (mesma razão do bloco acima; a 20261230190000 troca o USING).
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'events' AND policyname = 'Organizers view own or linked events'
  ) THEN
    CREATE POLICY "Organizers view own or linked events" ON public.events FOR SELECT TO authenticated
      USING (organizer_id = auth.uid() OR public.is_event_organizer(id));
  END IF;
END $guard$;
DROP POLICY IF EXISTS "Admins full access to events" ON public.events;
CREATE POLICY "Admins full access to events" ON public.events FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

DO $$
BEGIN
  DROP POLICY IF EXISTS "Organizers can update own events" ON public.events;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'ticket_batches' AND policyname = 'Admins manage batches'
  ) THEN
    CREATE POLICY "Organizers can update own events" ON public.events FOR UPDATE TO authenticated
      USING (public.is_event_organizer(id));
  END IF;
END $$;

-- orders
DROP POLICY IF EXISTS "Organizers can view all orders" ON public.orders;
DROP POLICY IF EXISTS "Organizers view orders of their events" ON public.orders;
CREATE POLICY "Organizers view orders of their events" ON public.orders FOR SELECT TO authenticated
  USING (public.is_event_organizer(event_id));

-- tickets
DO $$
BEGIN
  IF to_regprocedure('public.is_event_producer(uuid)') IS NULL THEN
    DROP POLICY IF EXISTS "Users can view own tickets" ON public.tickets;
    CREATE POLICY "Users can view own tickets" ON public.tickets FOR SELECT TO authenticated
      USING (user_id = auth.uid() OR public.is_event_organizer(event_id));
  END IF;
END $$;
