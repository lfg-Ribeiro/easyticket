-- Segurança (patch A — só banco). Idempotente: pode rodar mais de uma vez.
-- Achados do Lovable cobertos aqui:
--   * estoque/lote por visitante ......... consume_batch_tickets aberta a anon, sem dono e aceitando
--                                          quantidade negativa ("inflate", "reduce stock",
--                                          "switch which batch is for sale")
--   * produtor só leitura ................. produtor reabria ingresso usado, virava lote e editava
--                                          combos ("reopen used tickets", "switch an event's batches")
--   * "dono" por e-mail fixo .............. regras "Super Admin" e handle_new_user liberavam acesso
--                                          pelo e-mail no token, não pelo cargo
--                                          ("privileged roles with unverified email",
--                                          "removed collaborators keep their access")
--   * funções abertas a visitantes ........ cargo, e-mails dos donos, lote/afiliado de evento privado,
--                                          transferência ("elevated roles", "private ticket
--                                          batches", "private affiliate names")
--   * limite de envios .................... tabela + função para as Edge Functions limitarem
--                                          reset de senha e cortesias (usado pelo patch B)
-- Nada aqui mexe em Asaas, checkout ou e-mails. Só a service_role (Edge Functions) e admins ganham
-- ou mantêm acesso; o front continua funcionando (ver comentários em cada bloco).

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Estoque: consume_batch_tickets só para o servidor e só com quantidade positiva
--    Única chamada: asaas-webhook (service_role), na reemissão de pedido legado.
CREATE OR REPLACE FUNCTION public.consume_batch_tickets(p_batch_id uuid, p_quantity integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch record;
  v_new_available integer;
BEGIN
  IF p_quantity IS NULL OR p_quantity < 1 THEN
    RETURN jsonb_build_object('error', 'Quantidade inválida');
  END IF;

  SELECT * INTO v_batch FROM public.ticket_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Lote não encontrado');
  END IF;
  IF v_batch.status != 'active' THEN
    RETURN jsonb_build_object('error', 'Este lote não está mais disponível');
  END IF;
  IF v_batch.available_quantity < p_quantity THEN
    RETURN jsonb_build_object('error',
      'A quantidade solicitada excede os ingressos restantes neste lote. Disponível: ' || v_batch.available_quantity);
  END IF;

  v_new_available := v_batch.available_quantity - p_quantity;
  UPDATE public.ticket_batches SET available_quantity = v_new_available WHERE id = p_batch_id;
  PERFORM public.after_batch_stock_change(p_batch_id);
  RETURN jsonb_build_object('success', true, 'remaining', v_new_available);
END;
$$;
REVOKE ALL ON FUNCTION public.consume_batch_tickets(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_batch_tickets(uuid, integer) TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) Produtor (organizer) é só leitura
-- 2a) Ingressos: o front nunca altera ingresso direto (check-in passa pela Edge Function
--     validate-ticket, com service_role). A regra só servia para o produtor "reabrir" ingresso usado.
DROP POLICY IF EXISTS "Organizers can update tickets for their events" ON public.tickets;

-- 2b) Virar lote: só admin (antes: produtor vinculado ou o e-mail fixo do master).
CREATE OR REPLACE FUNCTION public.activate_batch(p_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch record;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RETURN jsonb_build_object('error', 'Não autorizado');
  END IF;

  SELECT * INTO v_batch FROM public.ticket_batches WHERE id = p_batch_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Lote não encontrado');
  END IF;

  -- Só o setor do lote escolhido: os outros setores continuam com o lote que já tinham
  UPDATE public.ticket_batches
  SET is_active = (id = p_batch_id),
      status = CASE
        WHEN id = p_batch_id AND available_quantity > 0 THEN 'active'
        WHEN id <> p_batch_id AND status = 'active' THEN 'inactive'
        ELSE status
      END
  WHERE event_id = v_batch.event_id AND sector_name = v_batch.sector_name;

  RETURN jsonb_build_object('success', true, 'batch_id', p_batch_id, 'sector_name', v_batch.sector_name);
END;
$$;
REVOKE ALL ON FUNCTION public.activate_batch(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_batch(uuid) TO authenticated, service_role;

-- 2c) Combos: produtor continua vendo ("Producers can view combos of their events"); só admin edita
--     (Criar/Editar evento, que já só aparece para admin).
DROP POLICY IF EXISTS "Organizers can manage combos" ON public.ticket_combos;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) "Super Admin" pelo e-mail do token -> cargo admin
--    Hoje o único admin é a conta master, que já tem o cargo: ninguém perde acesso.
DROP POLICY IF EXISTS "Super Admin full access to events" ON public.events;          -- já existe "Admins full access to events"

DROP POLICY IF EXISTS "Super Admin full access to orders" ON public.orders;
DROP POLICY IF EXISTS "Admins full access to orders" ON public.orders;
CREATE POLICY "Admins full access to orders" ON public.orders FOR ALL TO authenticated
  USING (public.has_role((SELECT auth.uid()), 'admin')) WITH CHECK (public.has_role((SELECT auth.uid()), 'admin'));

DROP POLICY IF EXISTS "Super Admin full access to order items" ON public.order_items;
DROP POLICY IF EXISTS "Admins full access to order items" ON public.order_items;
CREATE POLICY "Admins full access to order items" ON public.order_items FOR ALL TO authenticated
  USING (public.has_role((SELECT auth.uid()), 'admin')) WITH CHECK (public.has_role((SELECT auth.uid()), 'admin'));

DROP POLICY IF EXISTS "Super Admin full access to tickets" ON public.tickets;
-- Ingressos: cortesia 'admin' (dos donos) continua invisível para quem é admin mas não é dono.
DROP POLICY IF EXISTS "Admins full access to tickets" ON public.tickets;
CREATE POLICY "Admins full access to tickets" ON public.tickets FOR ALL TO authenticated
  USING (public.has_role((SELECT auth.uid()), 'admin')
         AND (courtesy_type IS DISTINCT FROM 'admin' OR public.is_platform_owner()))
  WITH CHECK (public.has_role((SELECT auth.uid()), 'admin')
              AND (courtesy_type IS DISTINCT FROM 'admin' OR public.is_platform_owner()));

DROP POLICY IF EXISTS "Super Admin full access to combos" ON public.ticket_combos;
DROP POLICY IF EXISTS "Admins full access to combos" ON public.ticket_combos;
CREATE POLICY "Admins full access to combos" ON public.ticket_combos FOR ALL TO authenticated
  USING (public.has_role((SELECT auth.uid()), 'admin')) WITH CHECK (public.has_role((SELECT auth.uid()), 'admin'));

DROP POLICY IF EXISTS "Super Admin full access to profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins full access to profiles" ON public.profiles;
CREATE POLICY "Admins full access to profiles" ON public.profiles FOR ALL TO authenticated
  USING (public.has_role((SELECT auth.uid()), 'admin')) WITH CHECK (public.has_role((SELECT auth.uid()), 'admin'));

DROP POLICY IF EXISTS "Admins manage batches" ON public.ticket_batches;
CREATE POLICY "Admins manage batches" ON public.ticket_batches FOR ALL TO authenticated
  USING (public.has_role((SELECT auth.uid()), 'admin')) WITH CHECK (public.has_role((SELECT auth.uid()), 'admin'));

-- Cadastro: não dá mais cargo pelo e-mail (o cargo de admin/produtor é dado em Gestão de Acessos).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (auth_id, email, full_name, cpf, phone)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'cpf', '')), ''),
    NULLIF(TRIM(COALESCE(NEW.raw_user_meta_data->>'phone', '')), '')
  );
  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'user') ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) Funções que visitantes (anon) não precisam chamar
--    Todas as regras que usam estas funções são "TO authenticated", então tirar o anon não muda o
--    que um visitante vê; só impede consultas diretas pela API.
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.has_role(uuid, public.app_role)',
    'public.is_platform_admin()',
    'public.is_platform_owner()',
    'public.is_event_organizer(uuid)',
    'public.is_event_producer(uuid)',
    'public.can_issue_courtesy(uuid)',
    'public.transfer_ticket(uuid, text)'
  ] LOOP
    IF to_regprocedure(fn) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn);
    END IF;
  END LOOP;
END $$;

-- E-mails dos donos: só as funções do banco (SECURITY DEFINER) usam.
REVOKE ALL ON FUNCTION public.platform_owner_emails() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_owner_emails() TO service_role;

-- Lote atual do setor: a página do evento chama sem login, então continua aberta, mas só responde
-- para evento publicado (ou para admin/produtor do evento, que preparam evento ainda fechado).
CREATE OR REPLACE FUNCTION public.current_sector_batch_id(p_event_id uuid, p_sector_name text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.id
  FROM public.ticket_batches b
  WHERE b.event_id = p_event_id
    AND b.sector_name = p_sector_name
    AND b.available_quantity > 0
    AND (
      EXISTS (SELECT 1 FROM public.events e WHERE e.id = p_event_id AND e.published AND e.deleted_at IS NULL)
      OR (auth.uid() IS NOT NULL AND (public.has_role(auth.uid(), 'admin') OR public.is_event_organizer(p_event_id)))
    )
  ORDER BY b.is_active DESC, b.sort_order ASC, b.created_at ASC, b.id ASC
  LIMIT 1
$$;

-- Nome do afiliado ("indicado por"): continua aberto para a página do evento, só para evento publicado.
CREATE OR REPLACE FUNCTION public.get_affiliate_name(p_event_id uuid, p_ref_code text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.name
  FROM public.event_affiliates a
  JOIN public.events e ON e.id = a.event_id AND e.published AND e.deleted_at IS NULL
  WHERE a.event_id = p_event_id
    AND a.ref_code = lower(trim(coalesce(p_ref_code, '')))
  LIMIT 1
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5) Limite de envios (reset de senha, cortesia) para as Edge Functions
--    A chave é guardada só como hash (nada de e-mail em texto puro). Sem regras de RLS: só a
--    service_role acessa a tabela, e só pela função.
CREATE TABLE IF NOT EXISTS public.rate_limits (
  key_hash text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  hits integer NOT NULL DEFAULT 0
);
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limits FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_rate_limit(p_key text, p_max integer, p_window_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hash text := encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
  v_window interval := make_interval(secs => greatest(coalesce(p_window_seconds, 60), 1));
  v_hits integer;
BEGIN
  INSERT INTO public.rate_limits AS r (key_hash, window_start, hits)
  VALUES (v_hash, now(), 1)
  ON CONFLICT (key_hash) DO UPDATE SET
    hits = CASE WHEN r.window_start < now() - v_window THEN 1 ELSE r.hits + 1 END,
    window_start = CASE WHEN r.window_start < now() - v_window THEN now() ELSE r.window_start END
  RETURNING hits INTO v_hits;

  -- faxina leve: janelas com mais de 1 dia
  DELETE FROM public.rate_limits WHERE window_start < now() - interval '1 day' AND key_hash <> v_hash;

  RETURN v_hits <= greatest(coalesce(p_max, 1), 1);
END;
$$;
REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;
