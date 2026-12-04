-- =====================================================================
-- Etapa 7.1 — Múltiplos setores / tipos de ingresso simultâneos
-- (Pista, VIP, Camarote, Backstage…)
--
--   * ticket_batches.sector_name -> setor do lote ('Geral' para todos os lotes antigos)
--   * tickets.sector_name        -> setor impresso no ingresso (copiado do lote)
--   * order_items                -> itens do pedido (lote, setor, quantidade, preço unitário)
--   * reserve_order_items()      -> reserva ATÔMICA de vários setores num único pedido:
--                                   trava os lotes (FOR UPDATE ordenado por id), valida tudo,
--                                   baixa o estoque, grava itens/ingressos e recalcula os
--                                   valores do pedido com os preços do banco. Qualquer setor
--                                   sem estoque => exceção e NADA é gravado.
--   * release_order_items()      -> devolve o estoque de todos os itens de um pedido
--   * cleanup_expired_orders()   -> passa a devolver o estoque por item (e uma única vez)
--   * reissue_order_tickets()    -> re-emite ingressos de pedido pago que tinha expirado
--   * activate_batch() / consume_batch_tickets() -> a "virada de lote" agora é por setor
--
-- Lote "à venda" de um setor (mesma regra da página do evento):
--   o lote com is_active = true que ainda tem estoque; se não houver, o primeiro lote
--   do setor (sort_order) que ainda tem estoque.
--
-- Retrocompatibilidade: eventos antigos têm um único setor 'Geral' e continuam iguais.
-- Migration idempotente: pode rodar mais de uma vez (supabase db push ou SQL Editor).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Colunas de setor
-- ---------------------------------------------------------------------
ALTER TABLE public.ticket_batches ADD COLUMN IF NOT EXISTS sector_name text NOT NULL DEFAULT 'Geral';
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS sector_name text NOT NULL DEFAULT 'Geral';

-- Normaliza o nome do setor: espaços aparados/colapsados; vazio => 'Geral'
CREATE OR REPLACE FUNCTION public.normalize_sector_name(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT coalesce(nullif(left(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), 40), ''), 'Geral')
$$;

UPDATE public.ticket_batches
SET sector_name = public.normalize_sector_name(sector_name)
WHERE sector_name IS DISTINCT FROM public.normalize_sector_name(sector_name);

ALTER TABLE public.ticket_batches DROP CONSTRAINT IF EXISTS ticket_batches_sector_name_check;
ALTER TABLE public.ticket_batches
  ADD CONSTRAINT ticket_batches_sector_name_check
  CHECK (char_length(sector_name) BETWEEN 1 AND 40 AND sector_name = btrim(sector_name));

CREATE INDEX IF NOT EXISTS idx_ticket_batches_event_sector
  ON public.ticket_batches (event_id, sector_name, sort_order);

CREATE OR REPLACE FUNCTION public.set_batch_sector_name()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.sector_name := public.normalize_sector_name(NEW.sector_name);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_set_batch_sector_name ON public.ticket_batches;
CREATE TRIGGER trg_set_batch_sector_name
  BEFORE INSERT OR UPDATE OF sector_name ON public.ticket_batches
  FOR EACH ROW EXECUTE FUNCTION public.set_batch_sector_name();

-- Ingresso com lote: o setor vem SEMPRE do lote (vale para qualquer origem de inserção,
-- inclusive a versão antiga do create-checkout, que não conhece setores).
CREATE OR REPLACE FUNCTION public.set_ticket_sector_name()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sector text;
BEGIN
  IF NEW.batch_id IS NOT NULL THEN
    SELECT sector_name INTO v_sector FROM public.ticket_batches WHERE id = NEW.batch_id;
    IF v_sector IS NOT NULL THEN
      NEW.sector_name := v_sector;
    END IF;
  END IF;
  NEW.sector_name := public.normalize_sector_name(NEW.sector_name);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_set_ticket_sector_name ON public.tickets;
CREATE TRIGGER trg_set_ticket_sector_name
  BEFORE INSERT OR UPDATE OF batch_id ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.set_ticket_sector_name();

-- Ingressos antigos: copia o setor do lote (hoje todos 'Geral'; idempotente)
UPDATE public.tickets t
SET sector_name = b.sector_name
FROM public.ticket_batches b
WHERE t.batch_id = b.id AND t.sector_name IS DISTINCT FROM b.sector_name;

-- ---------------------------------------------------------------------
-- 2. Itens do pedido
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  batch_id uuid REFERENCES public.ticket_batches(id) ON DELETE SET NULL,
  sector_name text NOT NULL DEFAULT 'Geral',
  batch_name text,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(10,2) NOT NULL CHECK (unit_price >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON public.order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_event_sector ON public.order_items (event_id, sector_name);

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Buyers can view own order items" ON public.order_items;
DROP POLICY IF EXISTS "Ticket holders can view order items" ON public.order_items;
DROP POLICY IF EXISTS "Producers can view order items of their events" ON public.order_items;
DROP POLICY IF EXISTS "Super Admin full access to order items" ON public.order_items;

-- Checagem do comprador fora da RLS de orders (que compara e-mail com maiúsculas/minúsculas)
CREATE OR REPLACE FUNCTION public.is_order_buyer(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = p_order_id
      AND coalesce(auth.jwt() ->> 'email', '') <> ''
      AND lower(o.buyer_email) = lower(auth.jwt() ->> 'email')
  );
$$;
REVOKE ALL ON FUNCTION public.is_order_buyer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_order_buyer(uuid) TO authenticated, service_role;

CREATE POLICY "Buyers can view own order items"
ON public.order_items FOR SELECT TO authenticated
USING (public.is_order_buyer(order_id));

CREATE POLICY "Ticket holders can view order items"
ON public.order_items FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.tickets t
  WHERE t.order_id = order_items.order_id AND t.user_id = auth.uid()
));

CREATE POLICY "Producers can view order items of their events"
ON public.order_items FOR SELECT TO authenticated
USING (public.is_event_producer(event_id) OR public.is_platform_admin());

CREATE POLICY "Super Admin full access to order items"
ON public.order_items FOR ALL TO authenticated
USING ((auth.jwt() ->> 'email') = 'lribeiro@easyticket.com')
WITH CHECK ((auth.jwt() ->> 'email') = 'lribeiro@easyticket.com');

-- Escrita só pelo servidor (Edge Functions com service role e funções SECURITY DEFINER)
REVOKE INSERT, UPDATE, DELETE ON public.order_items FROM anon, authenticated;

-- Pedidos antigos: um item por lote, a partir dos ingressos (preço = valor pago por ingresso)
INSERT INTO public.order_items (order_id, event_id, batch_id, sector_name, batch_name, quantity, unit_price, created_at)
SELECT
  o.id,
  o.event_id,
  t.batch_id,
  coalesce(b.sector_name, 'Geral'),
  b.name,
  count(*)::int,
  round(coalesce(o.subtotal / nullif(o.quantity, 0), b.price, 0), 2),
  o.created_at
FROM public.orders o
JOIN public.tickets t ON t.order_id = o.id
LEFT JOIN public.ticket_batches b ON b.id = t.batch_id
WHERE NOT EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.order_id = o.id)
GROUP BY o.id, o.event_id, t.batch_id, b.sector_name, b.name, b.price, o.subtotal, o.quantity, o.created_at;

-- ---------------------------------------------------------------------
-- 3. Lote à venda de um setor
-- ---------------------------------------------------------------------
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
  ORDER BY b.is_active DESC, b.sort_order ASC, b.created_at ASC, b.id ASC
  LIMIT 1
$$;

-- Ajusta o "status" (legado) depois de uma baixa de estoque: lote zerado => sold_out e o
-- próximo lote inativo DO MESMO SETOR passa a 'active'.
CREATE OR REPLACE FUNCTION public.after_batch_stock_change(p_batch_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch record;
BEGIN
  SELECT * INTO v_batch FROM public.ticket_batches WHERE id = p_batch_id;
  IF NOT FOUND OR v_batch.available_quantity > 0 THEN
    RETURN;
  END IF;

  UPDATE public.ticket_batches SET status = 'sold_out' WHERE id = p_batch_id;

  UPDATE public.ticket_batches
  SET status = 'active'
  WHERE id = (
    SELECT id FROM public.ticket_batches
    WHERE event_id = v_batch.event_id
      AND sector_name = v_batch.sector_name
      AND status = 'inactive'
      AND available_quantity > 0
    ORDER BY sort_order ASC
    LIMIT 1
  );
END;
$$;

-- ---------------------------------------------------------------------
-- 4. Reserva atômica multi-setor
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reserve_order_items(
  p_order_id uuid,
  p_items jsonb,
  p_holder_name text,
  p_holder_email text,
  p_holder_cpf text DEFAULT NULL,
  p_user_id uuid DEFAULT NULL,
  p_max_tickets integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order record;
  v_event record;
  v_batch record;
  v_ids uuid[];
  v_qtys integer[];
  k integer;
  v_total_qty integer := 0;
  v_subtotal numeric(12,2) := 0;
  v_fee numeric(10,2);
  v_total numeric(10,2);
  v_ticket_index integer := 0;
  v_items jsonb := '[]'::jsonb;
  v_tickets jsonb := '[]'::jsonb;
  v_ticket record;
  v_cpf text := nullif(regexp_replace(coalesce(p_holder_cpf, ''), '\D', '', 'g'), '');
  i integer;
BEGIN
  -- Pedido: precisa existir, estar pendente e ainda não ter itens/ingressos
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_order.payment_status <> 'pending' THEN
    RAISE EXCEPTION 'Este pedido não está mais pendente' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.order_items WHERE order_id = p_order_id)
     OR EXISTS (SELECT 1 FROM public.tickets WHERE order_id = p_order_id) THEN
    RAISE EXCEPTION 'Este pedido já tem ingressos reservados' USING ERRCODE = '22023';
  END IF;

  SELECT id, fee_absorbed, deleted_at INTO v_event FROM public.events WHERE id = v_order.event_id;
  IF NOT FOUND OR v_event.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Evento não encontrado' USING ERRCODE = 'P0002';
  END IF;

  -- Itens: array de { batch_id, quantity }; repetições do mesmo lote são somadas
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Selecione ao menos um ingresso' USING ERRCODE = '22023';
  END IF;

  BEGIN
    SELECT array_agg(s.batch_id ORDER BY s.batch_id), array_agg(s.quantity ORDER BY s.batch_id)
    INTO v_ids, v_qtys
    FROM (
      SELECT (e ->> 'batch_id')::uuid AS batch_id, sum((e ->> 'quantity')::integer)::integer AS quantity
      FROM jsonb_array_elements(p_items) e
      GROUP BY 1
    ) s;
  EXCEPTION WHEN data_exception THEN
    RAISE EXCEPTION 'Itens do pedido inválidos' USING ERRCODE = '22023';
  END;

  IF v_ids IS NULL OR array_position(v_ids, NULL) IS NOT NULL
     OR EXISTS (SELECT 1 FROM unnest(v_qtys) q WHERE q IS NULL OR q < 1) THEN
    RAISE EXCEPTION 'Itens do pedido inválidos' USING ERRCODE = '22023';
  END IF;

  SELECT sum(q) INTO v_total_qty FROM unnest(v_qtys) q;
  IF v_total_qty > p_max_tickets THEN
    RAISE EXCEPTION 'Máximo de % ingressos por pedido', p_max_tickets USING ERRCODE = '22023';
  END IF;

  -- Trava os lotes envolvidos (e os demais lotes dos mesmos setores, que decidem qual lote
  -- está à venda) sempre na ordem do id: duas compras simultâneas nunca se travam mutuamente.
  PERFORM 1
  FROM public.ticket_batches b
  WHERE b.event_id = v_order.event_id
    AND b.sector_name IN (
      SELECT tb.sector_name FROM public.ticket_batches tb
      WHERE tb.id = ANY (v_ids)
    )
  ORDER BY b.id
  FOR UPDATE;

  -- Valida TUDO antes de mexer no estoque
  FOR k IN 1..array_length(v_ids, 1) LOOP
    SELECT * INTO v_batch FROM public.ticket_batches WHERE id = v_ids[k];
    IF NOT FOUND OR v_batch.event_id <> v_order.event_id THEN
      RAISE EXCEPTION 'Um dos lotes escolhidos não pertence a este evento' USING ERRCODE = '22023';
    END IF;
    IF public.current_sector_batch_id(v_order.event_id, v_batch.sector_name) IS DISTINCT FROM v_batch.id THEN
      RAISE EXCEPTION 'Setor %: o % não está mais à venda. Atualize a página.', v_batch.sector_name, v_batch.name
        USING ERRCODE = 'P0001', HINT = 'batch_unavailable';
    END IF;
    IF v_batch.available_quantity < v_qtys[k] THEN
      RAISE EXCEPTION 'Setor %: restam apenas % ingresso(s) no %.', v_batch.sector_name, v_batch.available_quantity, v_batch.name
        USING ERRCODE = 'P0001', HINT = 'insufficient_stock';
    END IF;
  END LOOP;

  -- Baixa de estoque, itens e ingressos (1 QR Code por unidade)
  FOR k IN 1..array_length(v_ids, 1) LOOP
    SELECT * INTO v_batch FROM public.ticket_batches WHERE id = v_ids[k];

    UPDATE public.ticket_batches
    SET available_quantity = available_quantity - v_qtys[k]
    WHERE id = v_batch.id;
    PERFORM public.after_batch_stock_change(v_batch.id);

    INSERT INTO public.order_items (order_id, event_id, batch_id, sector_name, batch_name, quantity, unit_price)
    VALUES (p_order_id, v_order.event_id, v_batch.id, v_batch.sector_name, v_batch.name, v_qtys[k], v_batch.price);

    v_subtotal := v_subtotal + v_batch.price * v_qtys[k];
    v_items := v_items || jsonb_build_object(
      'batch_id', v_batch.id,
      'batch_name', v_batch.name,
      'sector_name', v_batch.sector_name,
      'quantity', v_qtys[k],
      'unit_price', v_batch.price
    );

    FOR i IN 1..v_qtys[k] LOOP
      v_ticket_index := v_ticket_index + 1;
      INSERT INTO public.tickets (
        order_id, event_id, batch_id, sector_name, qr_code,
        holder_name, holder_email, holder_cpf, check_in_status, user_id
      ) VALUES (
        p_order_id, v_order.event_id, v_batch.id, v_batch.sector_name, public.generate_ticket_qr(v_ticket_index),
        p_holder_name, p_holder_email, v_cpf, 'valid', p_user_id
      )
      RETURNING id, qr_code, sector_name, batch_id INTO v_ticket;
      v_tickets := v_tickets || jsonb_build_object(
        'id', v_ticket.id, 'qr_code', v_ticket.qr_code, 'sector_name', v_ticket.sector_name, 'batch_id', v_ticket.batch_id
      );
    END LOOP;
  END LOOP;

  -- Valores do pedido com os preços do BANCO (o front nunca define o valor cobrado).
  -- Taxa: 5% com mínimo de R$ 2,50 por pedido, salvo evento com taxa absorvida.
  v_fee := CASE WHEN coalesce(v_event.fee_absorbed, false) THEN 0 ELSE greatest(round(v_subtotal * 0.05, 2), 2.50) END;
  v_total := v_subtotal + v_fee;

  UPDATE public.orders
  SET quantity = v_total_qty,
      subtotal = v_subtotal,
      service_fee = v_fee,
      platform_fee = v_fee,
      total_amount = v_total
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'quantity', v_total_qty,
    'subtotal', v_subtotal,
    'service_fee', v_fee,
    'total_amount', v_total,
    'items', v_items,
    'tickets', v_tickets
  );
END;
$$;

-- ---------------------------------------------------------------------
-- 5. Devolução de estoque de um pedido (todos os itens)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.release_order_items(p_order_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row record;
  v_batch record;
  v_released integer := 0;
BEGIN
  -- Itens do pedido; pedidos antigos (sem itens) usam os ingressos agrupados por lote
  FOR v_row IN
    WITH from_items AS (
      SELECT batch_id, sum(quantity)::int AS quantity
      FROM public.order_items
      WHERE order_id = p_order_id AND batch_id IS NOT NULL
      GROUP BY batch_id
    ),
    from_tickets AS (
      SELECT batch_id, count(*)::int AS quantity
      FROM public.tickets
      WHERE order_id = p_order_id AND batch_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.order_items WHERE order_id = p_order_id)
      GROUP BY batch_id
    )
    SELECT * FROM from_items
    UNION ALL
    SELECT * FROM from_tickets
    ORDER BY batch_id
  LOOP
    SELECT * INTO v_batch FROM public.ticket_batches WHERE id = v_row.batch_id FOR UPDATE;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    UPDATE public.ticket_batches
    SET available_quantity = available_quantity + v_row.quantity
    WHERE id = v_row.batch_id;
    v_released := v_released + v_row.quantity;

    -- Lote esgotado que voltou a ter estoque: reativa se não houver outro ativo NO SETOR
    IF v_batch.status = 'sold_out' AND NOT EXISTS (
      SELECT 1 FROM public.ticket_batches
      WHERE event_id = v_batch.event_id AND sector_name = v_batch.sector_name AND status = 'active'
    ) THEN
      UPDATE public.ticket_batches SET status = 'active' WHERE id = v_row.batch_id;
    END IF;
  END LOOP;

  DELETE FROM public.tickets WHERE order_id = p_order_id;
  RETURN v_released;
END;
$$;

-- Pedidos pendentes há mais de 15 min: expiram e devolvem o estoque de TODOS os itens,
-- uma única vez por pedido (a versão anterior somava a quantidade uma vez por ingresso).
CREATE OR REPLACE FUNCTION public.cleanup_expired_orders()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_order record;
  v_count integer := 0;
BEGIN
  FOR v_order IN
    SELECT o.id
    FROM public.orders o
    WHERE o.payment_status = 'pending'
      AND o.created_at < NOW() - INTERVAL '15 minutes'
    ORDER BY o.created_at
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.orders SET payment_status = 'expired' WHERE id = v_order.id;
    PERFORM public.release_order_items(v_order.id);
    v_count := v_count + 1;
  END LOOP;

  RETURN jsonb_build_object('expired_count', v_count);
END;
$$;

-- ---------------------------------------------------------------------
-- 6. Pedido pago depois de expirar: re-emite os ingressos de cada item
--    (o cliente pagou: os ingressos saem mesmo que o lote já tenha sido revendido)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reissue_order_tickets(p_order_id uuid, p_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order record;
  v_item record;
  v_batch record;
  v_index integer := 0;
  v_issued integer := 0;
  v_oversold integer := 0;
  i integer;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'order_not_found');
  END IF;
  IF EXISTS (SELECT 1 FROM public.tickets WHERE order_id = p_order_id) THEN
    RETURN jsonb_build_object('issued', 0, 'already_has_tickets', true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.order_items WHERE order_id = p_order_id) THEN
    RETURN jsonb_build_object('issued', 0, 'legacy', true);
  END IF;

  FOR v_item IN SELECT * FROM public.order_items WHERE order_id = p_order_id ORDER BY batch_id NULLS LAST, id LOOP
    IF v_item.batch_id IS NOT NULL THEN
      SELECT * INTO v_batch FROM public.ticket_batches WHERE id = v_item.batch_id FOR UPDATE;
      IF FOUND THEN
        v_oversold := v_oversold + greatest(v_item.quantity - v_batch.available_quantity, 0);
        UPDATE public.ticket_batches
        SET available_quantity = greatest(available_quantity - v_item.quantity, 0)
        WHERE id = v_item.batch_id;
        PERFORM public.after_batch_stock_change(v_item.batch_id);
      END IF;
    END IF;

    FOR i IN 1..v_item.quantity LOOP
      v_index := v_index + 1;
      INSERT INTO public.tickets (
        order_id, event_id, batch_id, sector_name, qr_code,
        holder_name, holder_email, holder_cpf, check_in_status, user_id
      ) VALUES (
        p_order_id, v_order.event_id, v_item.batch_id, v_item.sector_name, public.generate_ticket_qr(v_index),
        v_order.buyer_name, v_order.buyer_email,
        nullif(regexp_replace(coalesce(v_order.buyer_cpf, ''), '\D', '', 'g'), ''),
        'valid', p_user_id
      );
      v_issued := v_issued + 1;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object('issued', v_issued, 'oversold', v_oversold);
END;
$$;

-- ---------------------------------------------------------------------
-- 7. Virada de lote por setor
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activate_batch(p_batch_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch record;
BEGIN
  SELECT * INTO v_batch FROM public.ticket_batches WHERE id = p_batch_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Lote não encontrado');
  END IF;

  -- Authorization: only the event organizer or master admin
  IF NOT (
    public.is_event_organizer(v_batch.event_id)
    OR (auth.jwt() ->> 'email') = 'lribeiro@easyticket.com'
  ) THEN
    RETURN jsonb_build_object('error', 'Não autorizado');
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

-- Versão de 1 lote (ainda usada pela versão antiga do create-checkout): virada por setor
CREATE OR REPLACE FUNCTION public.consume_batch_tickets(
  p_batch_id uuid,
  p_quantity integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_batch record;
  v_new_available integer;
BEGIN
  SELECT * INTO v_batch
  FROM public.ticket_batches
  WHERE id = p_batch_id
  FOR UPDATE;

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

  UPDATE public.ticket_batches
  SET available_quantity = v_new_available
  WHERE id = p_batch_id;

  PERFORM public.after_batch_stock_change(p_batch_id);

  RETURN jsonb_build_object('success', true, 'remaining', v_new_available);
END;
$$;

-- ---------------------------------------------------------------------
-- 8. Permissões: reserva/liberação/re-emissão só pelo servidor (service role)
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.reserve_order_items(uuid, jsonb, text, text, text, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_order_items(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reissue_order_tickets(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.after_batch_stock_change(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_ticket_sector_name() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_order_items(uuid, jsonb, text, text, text, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_order_items(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.reissue_order_tickets(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.current_sector_batch_id(uuid, text) TO anon, authenticated, service_role;

COMMENT ON COLUMN public.ticket_batches.sector_name IS 'Setor do lote (Pista, VIP, Camarote…). Cada setor tem sua própria sequência de lotes; padrão Geral.';
COMMENT ON COLUMN public.tickets.sector_name IS 'Setor impresso no ingresso (copiado do lote).';
COMMENT ON TABLE public.order_items IS 'Itens do pedido: um por lote/setor, com o preço unitário cobrado.';

NOTIFY pgrst, 'reload schema';
