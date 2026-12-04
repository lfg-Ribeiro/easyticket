-- =====================================================================
-- Etapa 7.2 — Combos promocionais cruzados (Evento 1 + Evento X)
--
--   * ticket_combos            -> combos vendidos na página de um evento (Evento 1), com
--                                 estoque próprio e preço promocional. Dois modos:
--       - auto_generate_partner_ticket = true : cada unidade gera 2 ingressos independentes
--         (Evento 1 no setor primary_sector_name + Evento X no lote partner_batch_id), e o
--         estoque do lote parceiro é baixado junto, na mesma transação.
--       - auto_generate_partner_ticket = false: cada unidade gera 1 ingresso do Evento 1 com o
--         título do combo e as instruções de uso no parceiro (partner_instructions).
--   * order_items              -> item do tipo 'combo' (combo_id + "foto" do combo no momento da
--                                 compra: título, lote parceiro, instruções). A devolução de
--                                 estoque e a re-emissão usam essa foto, nunca a configuração
--                                 atual do combo (que o organizador pode ter mudado depois).
--   * tickets.combo_title / partner_instructions -> exibidos na carteira e no scanner.
--   * reserve_order_items / release_order_items / reissue_order_tickets passam a tratar combos.
--
-- Pré-requisito: 20261204150000_multi_sector_tickets.sql (Etapa 7.1).
-- Migration idempotente: pode rodar mais de uma vez (supabase db push ou SQL Editor).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tabela de combos
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ticket_combos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL CONSTRAINT ticket_combos_event_id_fkey REFERENCES public.events(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  price numeric(10,2) NOT NULL CONSTRAINT ticket_combos_price_check CHECK (price >= 0),
  total_quantity integer NOT NULL CONSTRAINT ticket_combos_total_quantity_check CHECK (total_quantity > 0),
  available_quantity integer NOT NULL CONSTRAINT ticket_combos_available_quantity_check CHECK (available_quantity >= 0),
  primary_sector_name text NOT NULL DEFAULT 'Geral',
  auto_generate_partner_ticket boolean NOT NULL DEFAULT false,
  partner_event_id uuid CONSTRAINT ticket_combos_partner_event_id_fkey REFERENCES public.events(id) ON DELETE SET NULL,
  partner_batch_id uuid CONSTRAINT ticket_combos_partner_batch_id_fkey REFERENCES public.ticket_batches(id) ON DELETE SET NULL,
  partner_instructions text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Emissão automática exige evento e lote parceiros
  CONSTRAINT ticket_combos_partner_required_check
    CHECK (NOT auto_generate_partner_ticket OR (partner_event_id IS NOT NULL AND partner_batch_id IS NOT NULL)),
  CONSTRAINT ticket_combos_partner_not_self_check
    CHECK (partner_event_id IS NULL OR partner_event_id <> event_id),
  CONSTRAINT ticket_combos_stock_check CHECK (available_quantity <= total_quantity),
  CONSTRAINT ticket_combos_title_check CHECK (char_length(btrim(title)) BETWEEN 1 AND 120)
);

CREATE INDEX IF NOT EXISTS idx_ticket_combos_event ON public.ticket_combos (event_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ticket_combos_partner_batch ON public.ticket_combos (partner_batch_id);
CREATE INDEX IF NOT EXISTS idx_ticket_combos_partner_event ON public.ticket_combos (partner_event_id);

-- Normaliza e valida o combo (vale para o painel e para qualquer outra origem)
CREATE OR REPLACE FUNCTION public.validate_ticket_combo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch_event uuid;
  v_partner_changed boolean;
BEGIN
  NEW.title := btrim(NEW.title);
  NEW.description := nullif(btrim(coalesce(NEW.description, '')), '');
  NEW.partner_instructions := nullif(btrim(coalesce(NEW.partner_instructions, '')), '');
  NEW.primary_sector_name := public.normalize_sector_name(NEW.primary_sector_name);

  -- Evento/lote parceiro apagado (ON DELETE SET NULL): em vez de travar a exclusão com o
  -- CHECK, o combo perde a emissão automática e sai de venda.
  IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1
     AND NEW.auto_generate_partner_ticket
     AND (NEW.partner_event_id IS NULL OR NEW.partner_batch_id IS NULL) THEN
    NEW.auto_generate_partner_ticket := false;
    NEW.is_active := false;
    RETURN NEW;
  END IF;

  IF NOT NEW.auto_generate_partner_ticket THEN
    -- Combo externo: não baixa estoque de lote nenhum
    NEW.partner_batch_id := NULL;
    RETURN NEW;
  END IF;

  IF NEW.partner_event_id IS NULL OR NEW.partner_batch_id IS NULL THEN
    RAISE EXCEPTION 'Escolha o evento parceiro e o lote/setor do ingresso automático'
      USING ERRCODE = '23514';
  END IF;

  SELECT event_id INTO v_batch_event FROM public.ticket_batches WHERE id = NEW.partner_batch_id;
  IF v_batch_event IS DISTINCT FROM NEW.partner_event_id THEN
    RAISE EXCEPTION 'O lote escolhido não pertence ao evento parceiro' USING ERRCODE = '22023';
  END IF;

  v_partner_changed := TG_OP = 'INSERT'
    OR NEW.partner_event_id IS DISTINCT FROM OLD.partner_event_id
    OR NEW.partner_batch_id IS DISTINCT FROM OLD.partner_batch_id
    OR NOT OLD.auto_generate_partner_ticket;

  IF v_partner_changed THEN
    IF EXISTS (SELECT 1 FROM public.events WHERE id = NEW.partner_event_id AND deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'O evento parceiro foi excluído' USING ERRCODE = '22023';
    END IF;
    -- Só dá para baixar estoque/emitir ingresso de um evento que você também organiza
    -- (chamadas do servidor, sem usuário logado, não passam por esta checagem).
    IF auth.uid() IS NOT NULL AND NOT (
      public.is_event_organizer(NEW.partner_event_id)
      OR (auth.jwt() ->> 'email') = 'lribeiro@easyticket.com'
    ) THEN
      RAISE EXCEPTION 'Você só pode vincular eventos que você organiza' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_ticket_combo ON public.ticket_combos;
CREATE TRIGGER trg_validate_ticket_combo
  BEFORE INSERT OR UPDATE ON public.ticket_combos
  FOR EACH ROW EXECUTE FUNCTION public.validate_ticket_combo();

-- RLS: vitrine pública só dos combos ativos de eventos publicados e não excluídos;
-- escrita pelo organizador dono do evento (mesma regra dos lotes) e pelo Super Admin.
ALTER TABLE public.ticket_combos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view active combos" ON public.ticket_combos;
DROP POLICY IF EXISTS "Producers can view combos of their events" ON public.ticket_combos;
DROP POLICY IF EXISTS "Organizers can manage combos" ON public.ticket_combos;
DROP POLICY IF EXISTS "Super Admin full access to combos" ON public.ticket_combos;

CREATE POLICY "Anyone can view active combos"
ON public.ticket_combos FOR SELECT
USING (
  is_active AND EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.id = ticket_combos.event_id AND e.published = true AND e.deleted_at IS NULL
  )
);

CREATE POLICY "Producers can view combos of their events"
ON public.ticket_combos FOR SELECT TO authenticated
USING (public.is_event_producer(event_id) OR public.is_platform_admin());

CREATE POLICY "Organizers can manage combos"
ON public.ticket_combos FOR ALL TO authenticated
USING (public.is_event_organizer(event_id))
WITH CHECK (public.is_event_organizer(event_id));

CREATE POLICY "Super Admin full access to combos"
ON public.ticket_combos FOR ALL TO authenticated
USING ((auth.jwt() ->> 'email') = 'lribeiro@easyticket.com')
WITH CHECK ((auth.jwt() ->> 'email') = 'lribeiro@easyticket.com');

GRANT SELECT ON public.ticket_combos TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.ticket_combos TO authenticated;
GRANT ALL ON public.ticket_combos TO service_role;

-- ---------------------------------------------------------------------
-- 2. Itens do pedido e ingressos
-- ---------------------------------------------------------------------
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT 'batch';
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS combo_id uuid;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS combo_title text;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS auto_partner_ticket boolean NOT NULL DEFAULT false;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS partner_event_id uuid;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS partner_batch_id uuid;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS partner_sector_name text;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS partner_instructions text;
ALTER TABLE public.order_items ALTER COLUMN batch_id DROP NOT NULL;

ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS order_items_combo_id_fkey;
ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_combo_id_fkey FOREIGN KEY (combo_id) REFERENCES public.ticket_combos(id) ON DELETE SET NULL;
ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS order_items_partner_event_id_fkey;
ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_partner_event_id_fkey FOREIGN KEY (partner_event_id) REFERENCES public.events(id) ON DELETE SET NULL;
ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS order_items_partner_batch_id_fkey;
ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_partner_batch_id_fkey FOREIGN KEY (partner_batch_id) REFERENCES public.ticket_batches(id) ON DELETE SET NULL;
ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS order_items_item_type_check;
ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_item_type_check CHECK (item_type IN ('batch', 'combo'));
ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS order_items_combo_title_check;
ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_combo_title_check CHECK (item_type <> 'combo' OR combo_title IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_order_items_combo ON public.order_items (combo_id);

ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS combo_id uuid;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS combo_title text;
ALTER TABLE public.tickets ADD COLUMN IF NOT EXISTS partner_instructions text;
ALTER TABLE public.tickets DROP CONSTRAINT IF EXISTS tickets_combo_id_fkey;
ALTER TABLE public.tickets
  ADD CONSTRAINT tickets_combo_id_fkey FOREIGN KEY (combo_id) REFERENCES public.ticket_combos(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_combo ON public.tickets (combo_id);

-- ---------------------------------------------------------------------
-- 3. Emissão dos ingressos de UM item do pedido (usada na reserva e na re-emissão)
--    batch -> 1 ingresso por unidade no lote/setor
--    combo -> 1 ingresso do Evento 1 por unidade (+ 1 do evento parceiro quando automático)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_order_item_tickets(
  p_item_id uuid,
  p_holder_name text,
  p_holder_email text,
  p_holder_cpf text,
  p_user_id uuid,
  p_start_index integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item record;
  v_ticket record;
  v_index integer := coalesce(p_start_index, 0);
  v_tickets jsonb := '[]'::jsonb;
  v_cpf text := nullif(regexp_replace(coalesce(p_holder_cpf, ''), '\D', '', 'g'), '');
  i integer;
BEGIN
  SELECT * INTO v_item FROM public.order_items WHERE id = p_item_id;
  IF NOT FOUND THEN
    RETURN v_tickets;
  END IF;

  FOR i IN 1..v_item.quantity LOOP
    -- Ingresso do evento do pedido (lote avulso ou combo no setor do combo)
    v_index := v_index + 1;
    INSERT INTO public.tickets (
      order_id, event_id, batch_id, sector_name, qr_code,
      holder_name, holder_email, holder_cpf, check_in_status, user_id,
      combo_id, combo_title, partner_instructions
    ) VALUES (
      v_item.order_id, v_item.event_id,
      CASE WHEN v_item.item_type = 'combo' THEN NULL ELSE v_item.batch_id END,
      v_item.sector_name, public.generate_ticket_qr(v_index),
      p_holder_name, p_holder_email, v_cpf, 'valid', p_user_id,
      v_item.combo_id, v_item.combo_title,
      CASE WHEN v_item.item_type = 'combo' AND NOT v_item.auto_partner_ticket THEN v_item.partner_instructions END
    )
    RETURNING id, qr_code, event_id, sector_name, batch_id, combo_title INTO v_ticket;
    v_tickets := v_tickets || jsonb_build_object(
      'id', v_ticket.id, 'qr_code', v_ticket.qr_code, 'event_id', v_ticket.event_id,
      'sector_name', v_ticket.sector_name, 'batch_id', v_ticket.batch_id, 'combo_title', v_ticket.combo_title
    );

    -- Segundo ingresso, independente, para o evento parceiro (setor vem do lote parceiro)
    IF v_item.item_type = 'combo' AND v_item.auto_partner_ticket AND v_item.partner_event_id IS NOT NULL THEN
      v_index := v_index + 1;
      INSERT INTO public.tickets (
        order_id, event_id, batch_id, sector_name, qr_code,
        holder_name, holder_email, holder_cpf, check_in_status, user_id,
        combo_id, combo_title
      ) VALUES (
        v_item.order_id, v_item.partner_event_id, v_item.partner_batch_id,
        coalesce(v_item.partner_sector_name, 'Geral'), public.generate_ticket_qr(v_index),
        p_holder_name, p_holder_email, v_cpf, 'valid', p_user_id,
        v_item.combo_id, v_item.combo_title
      )
      RETURNING id, qr_code, event_id, sector_name, batch_id, combo_title INTO v_ticket;
      v_tickets := v_tickets || jsonb_build_object(
        'id', v_ticket.id, 'qr_code', v_ticket.qr_code, 'event_id', v_ticket.event_id,
        'sector_name', v_ticket.sector_name, 'batch_id', v_ticket.batch_id, 'combo_title', v_ticket.combo_title
      );
    END IF;
  END LOOP;

  RETURN v_tickets;
END;
$$;

-- ---------------------------------------------------------------------
-- 4. Reserva atômica: setores avulsos + combos no mesmo pedido
--    p_items: [{ "batch_id": uuid, "quantity": n } | { "combo_id": uuid, "quantity": n }, …]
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
  v_combo record;
  v_row record;
  v_ids uuid[];
  v_qtys integer[];
  v_combo_ids uuid[];
  v_combo_qtys integer[];
  v_invalid integer;
  k integer;
  v_total_qty integer := 0;
  v_subtotal numeric(12,2) := 0;
  v_fee numeric(10,2);
  v_total numeric(10,2);
  v_ticket_index integer := 0;
  v_items jsonb := '[]'::jsonb;
  v_tickets jsonb := '[]'::jsonb;
  v_issued jsonb;
  v_item_id uuid;
  v_partner_sector text;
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

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Selecione ao menos um ingresso' USING ERRCODE = '22023';
  END IF;

  -- Cada item é OU um lote (batch_id) OU um combo (combo_id); repetições são somadas
  SELECT count(*) INTO v_invalid
  FROM jsonb_array_elements(p_items) e
  WHERE jsonb_typeof(e) <> 'object' OR (e ? 'batch_id') = (e ? 'combo_id');
  IF v_invalid > 0 THEN
    RAISE EXCEPTION 'Itens do pedido inválidos' USING ERRCODE = '22023';
  END IF;

  BEGIN
    SELECT array_agg(s.id ORDER BY s.id), array_agg(s.quantity ORDER BY s.id)
    INTO v_ids, v_qtys
    FROM (
      SELECT (e ->> 'batch_id')::uuid AS id, sum((e ->> 'quantity')::integer)::integer AS quantity
      FROM jsonb_array_elements(p_items) e
      WHERE e ? 'batch_id'
      GROUP BY 1
    ) s;

    SELECT array_agg(s.id ORDER BY s.id), array_agg(s.quantity ORDER BY s.id)
    INTO v_combo_ids, v_combo_qtys
    FROM (
      SELECT (e ->> 'combo_id')::uuid AS id, sum((e ->> 'quantity')::integer)::integer AS quantity
      FROM jsonb_array_elements(p_items) e
      WHERE e ? 'combo_id'
      GROUP BY 1
    ) s;
  EXCEPTION WHEN data_exception THEN
    RAISE EXCEPTION 'Itens do pedido inválidos' USING ERRCODE = '22023';
  END;

  v_ids := coalesce(v_ids, '{}');
  v_qtys := coalesce(v_qtys, '{}');
  v_combo_ids := coalesce(v_combo_ids, '{}');
  v_combo_qtys := coalesce(v_combo_qtys, '{}');

  IF array_position(v_ids, NULL) IS NOT NULL OR array_position(v_combo_ids, NULL) IS NOT NULL
     OR EXISTS (SELECT 1 FROM unnest(v_qtys || v_combo_qtys) q WHERE q IS NULL OR q < 1) THEN
    RAISE EXCEPTION 'Itens do pedido inválidos' USING ERRCODE = '22023';
  END IF;

  -- Limite por pedido: cada unidade de combo conta como 1 compra
  SELECT coalesce(sum(q), 0) INTO v_total_qty FROM unnest(v_qtys || v_combo_qtys) q;
  IF v_total_qty > p_max_tickets THEN
    RAISE EXCEPTION 'Máximo de % ingressos por pedido', p_max_tickets USING ERRCODE = '22023';
  END IF;

  -- Travas, sempre na mesma ordem (combos por id, depois lotes por id): duas compras
  -- simultâneas nunca se travam mutuamente.
  PERFORM 1 FROM public.ticket_combos c WHERE c.id = ANY (v_combo_ids) ORDER BY c.id FOR UPDATE;

  -- Lotes escolhidos + lotes parceiros dos combos automáticos, com os demais lotes dos mesmos
  -- setores (que decidem qual lote está à venda e são tocados pela virada de lote).
  PERFORM 1
  FROM public.ticket_batches b
  WHERE (b.event_id, b.sector_name) IN (
    SELECT tb.event_id, tb.sector_name
    FROM public.ticket_batches tb
    WHERE (tb.id = ANY (v_ids) AND tb.event_id = v_order.event_id)
       OR tb.id IN (
         SELECT c.partner_batch_id FROM public.ticket_combos c
         WHERE c.id = ANY (v_combo_ids) AND c.auto_generate_partner_ticket
       )
  )
  ORDER BY b.id
  FOR UPDATE;

  -- ---- Valida TUDO antes de mexer no estoque ----
  FOR k IN 1..coalesce(array_length(v_ids, 1), 0) LOOP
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

  FOR k IN 1..coalesce(array_length(v_combo_ids, 1), 0) LOOP
    SELECT * INTO v_combo FROM public.ticket_combos WHERE id = v_combo_ids[k];
    IF NOT FOUND OR v_combo.event_id <> v_order.event_id THEN
      RAISE EXCEPTION 'Um dos combos escolhidos não pertence a este evento' USING ERRCODE = '22023';
    END IF;
    IF NOT v_combo.is_active THEN
      RAISE EXCEPTION 'O combo "%" não está mais à venda. Atualize a página.', v_combo.title
        USING ERRCODE = 'P0001', HINT = 'combo_unavailable';
    END IF;
    IF v_combo.available_quantity < v_combo_qtys[k] THEN
      RAISE EXCEPTION 'Combo "%": restam apenas % unidade(s).', v_combo.title, v_combo.available_quantity
        USING ERRCODE = 'P0001', HINT = 'insufficient_stock';
    END IF;
    IF v_combo.auto_generate_partner_ticket THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.events e WHERE e.id = v_combo.partner_event_id AND e.deleted_at IS NULL
      ) OR NOT EXISTS (
        SELECT 1 FROM public.ticket_batches b WHERE b.id = v_combo.partner_batch_id AND b.event_id = v_combo.partner_event_id
      ) THEN
        RAISE EXCEPTION 'O evento parceiro do combo "%" não está mais disponível.', v_combo.title
          USING ERRCODE = 'P0001', HINT = 'combo_unavailable';
      END IF;
    END IF;
  END LOOP;

  -- Estoque do evento parceiro: soma a demanda de todos os combos que usam o mesmo lote
  FOR v_row IN
    SELECT c.partner_batch_id AS batch_id, sum(q.qty)::int AS qty, string_agg(DISTINCT c.title, ', ') AS titles
    FROM unnest(v_combo_ids, v_combo_qtys) AS q(id, qty)
    JOIN public.ticket_combos c ON c.id = q.id
    WHERE c.auto_generate_partner_ticket
    GROUP BY c.partner_batch_id
    ORDER BY c.partner_batch_id
  LOOP
    SELECT * INTO v_batch FROM public.ticket_batches WHERE id = v_row.batch_id;
    IF v_batch.available_quantity < v_row.qty THEN
      RAISE EXCEPTION 'Combo "%": o evento parceiro tem apenas % ingresso(s) disponível(is) no setor %.',
        v_row.titles, v_batch.available_quantity, v_batch.sector_name
        USING ERRCODE = 'P0001', HINT = 'partner_insufficient_stock';
    END IF;
  END LOOP;

  -- ---- Lotes avulsos: baixa de estoque, itens e ingressos ----
  FOR k IN 1..coalesce(array_length(v_ids, 1), 0) LOOP
    SELECT * INTO v_batch FROM public.ticket_batches WHERE id = v_ids[k];

    UPDATE public.ticket_batches
    SET available_quantity = available_quantity - v_qtys[k]
    WHERE id = v_batch.id;
    PERFORM public.after_batch_stock_change(v_batch.id);

    INSERT INTO public.order_items (order_id, event_id, item_type, batch_id, sector_name, batch_name, quantity, unit_price)
    VALUES (p_order_id, v_order.event_id, 'batch', v_batch.id, v_batch.sector_name, v_batch.name, v_qtys[k], v_batch.price)
    RETURNING id INTO v_item_id;

    v_subtotal := v_subtotal + v_batch.price * v_qtys[k];
    v_items := v_items || jsonb_build_object(
      'type', 'batch',
      'batch_id', v_batch.id,
      'batch_name', v_batch.name,
      'sector_name', v_batch.sector_name,
      'quantity', v_qtys[k],
      'unit_price', v_batch.price
    );

    v_issued := public.issue_order_item_tickets(v_item_id, p_holder_name, p_holder_email, p_holder_cpf, p_user_id, v_ticket_index);
    v_ticket_index := v_ticket_index + jsonb_array_length(v_issued);
    v_tickets := v_tickets || v_issued;
  END LOOP;

  -- ---- Combos: baixa o estoque do combo (e do lote parceiro), itens e ingressos ----
  FOR k IN 1..coalesce(array_length(v_combo_ids, 1), 0) LOOP
    SELECT * INTO v_combo FROM public.ticket_combos WHERE id = v_combo_ids[k];

    UPDATE public.ticket_combos
    SET available_quantity = available_quantity - v_combo_qtys[k]
    WHERE id = v_combo.id;

    v_partner_sector := NULL;
    IF v_combo.auto_generate_partner_ticket THEN
      UPDATE public.ticket_batches
      SET available_quantity = available_quantity - v_combo_qtys[k]
      WHERE id = v_combo.partner_batch_id
      RETURNING sector_name INTO v_partner_sector;
      PERFORM public.after_batch_stock_change(v_combo.partner_batch_id);
    END IF;

    INSERT INTO public.order_items (
      order_id, event_id, item_type, combo_id, combo_title, batch_id, sector_name, batch_name,
      quantity, unit_price, auto_partner_ticket, partner_event_id, partner_batch_id,
      partner_sector_name, partner_instructions
    ) VALUES (
      p_order_id, v_order.event_id, 'combo', v_combo.id, v_combo.title, NULL, v_combo.primary_sector_name, NULL,
      v_combo_qtys[k], v_combo.price, v_combo.auto_generate_partner_ticket,
      CASE WHEN v_combo.auto_generate_partner_ticket THEN v_combo.partner_event_id END,
      CASE WHEN v_combo.auto_generate_partner_ticket THEN v_combo.partner_batch_id END,
      v_partner_sector,
      CASE WHEN NOT v_combo.auto_generate_partner_ticket THEN v_combo.partner_instructions END
    )
    RETURNING id INTO v_item_id;

    v_subtotal := v_subtotal + v_combo.price * v_combo_qtys[k];
    v_items := v_items || jsonb_build_object(
      'type', 'combo',
      'combo_id', v_combo.id,
      'combo_title', v_combo.title,
      'sector_name', v_combo.primary_sector_name,
      'quantity', v_combo_qtys[k],
      'unit_price', v_combo.price,
      'auto_partner_ticket', v_combo.auto_generate_partner_ticket,
      'partner_event_id', CASE WHEN v_combo.auto_generate_partner_ticket THEN v_combo.partner_event_id END,
      'partner_sector_name', v_partner_sector
    );

    v_issued := public.issue_order_item_tickets(v_item_id, p_holder_name, p_holder_email, p_holder_cpf, p_user_id, v_ticket_index);
    v_ticket_index := v_ticket_index + jsonb_array_length(v_issued);
    v_tickets := v_tickets || v_issued;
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
-- 5. Devolução de estoque (expiração): combos, lotes avulsos e lotes parceiros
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
  -- Combos primeiro (mesma ordem de travas da reserva). Nunca passa do total do combo.
  FOR v_row IN
    SELECT combo_id, sum(quantity)::int AS quantity
    FROM public.order_items
    WHERE order_id = p_order_id AND item_type = 'combo' AND combo_id IS NOT NULL
    GROUP BY combo_id
    ORDER BY combo_id
  LOOP
    UPDATE public.ticket_combos
    SET available_quantity = least(total_quantity, available_quantity + v_row.quantity)
    WHERE id = v_row.combo_id;
    IF FOUND THEN
      v_released := v_released + v_row.quantity;
    END IF;
  END LOOP;

  -- Lotes: itens avulsos + lote parceiro dos combos automáticos (pela "foto" gravada no item);
  -- pedidos antigos (sem itens) usam os ingressos agrupados por lote.
  FOR v_row IN
    WITH from_items AS (
      SELECT batch_id, quantity
      FROM public.order_items
      WHERE order_id = p_order_id AND item_type = 'batch' AND batch_id IS NOT NULL
      UNION ALL
      SELECT partner_batch_id, quantity
      FROM public.order_items
      WHERE order_id = p_order_id AND item_type = 'combo' AND auto_partner_ticket AND partner_batch_id IS NOT NULL
    ),
    from_tickets AS (
      SELECT batch_id, 1 AS quantity
      FROM public.tickets
      WHERE order_id = p_order_id AND batch_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.order_items WHERE order_id = p_order_id)
    )
    SELECT batch_id, sum(quantity)::int AS quantity
    FROM (SELECT * FROM from_items UNION ALL SELECT * FROM from_tickets) all_rows
    GROUP BY batch_id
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

-- ---------------------------------------------------------------------
-- 6. Pedido pago depois de expirar: re-emite os ingressos de cada item
--    (o cliente pagou: os ingressos saem mesmo que o estoque já tenha sido revendido)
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
  v_combo record;
  v_index integer := 0;
  v_issued integer := 0;
  v_oversold integer := 0;
  v_tickets jsonb;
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

  -- Travas na mesma ordem da reserva: combos, depois lotes
  PERFORM 1 FROM public.ticket_combos c
  WHERE c.id IN (SELECT combo_id FROM public.order_items WHERE order_id = p_order_id AND item_type = 'combo')
  ORDER BY c.id FOR UPDATE;
  PERFORM 1 FROM public.ticket_batches b
  WHERE b.id IN (
    SELECT batch_id FROM public.order_items WHERE order_id = p_order_id AND item_type = 'batch'
    UNION
    SELECT partner_batch_id FROM public.order_items WHERE order_id = p_order_id AND item_type = 'combo' AND auto_partner_ticket
  )
  ORDER BY b.id FOR UPDATE;

  FOR v_item IN
    SELECT * FROM public.order_items WHERE order_id = p_order_id
    ORDER BY (item_type = 'combo'), batch_id NULLS LAST, id
  LOOP
    IF v_item.item_type = 'batch' AND v_item.batch_id IS NOT NULL THEN
      SELECT * INTO v_batch FROM public.ticket_batches WHERE id = v_item.batch_id;
      IF FOUND THEN
        v_oversold := v_oversold + greatest(v_item.quantity - v_batch.available_quantity, 0);
        UPDATE public.ticket_batches
        SET available_quantity = greatest(available_quantity - v_item.quantity, 0)
        WHERE id = v_item.batch_id;
        PERFORM public.after_batch_stock_change(v_item.batch_id);
      END IF;
    ELSIF v_item.item_type = 'combo' THEN
      IF v_item.combo_id IS NOT NULL THEN
        SELECT * INTO v_combo FROM public.ticket_combos WHERE id = v_item.combo_id;
        IF FOUND THEN
          v_oversold := v_oversold + greatest(v_item.quantity - v_combo.available_quantity, 0);
          UPDATE public.ticket_combos
          SET available_quantity = greatest(available_quantity - v_item.quantity, 0)
          WHERE id = v_item.combo_id;
        END IF;
      END IF;
      IF v_item.auto_partner_ticket AND v_item.partner_batch_id IS NOT NULL THEN
        SELECT * INTO v_batch FROM public.ticket_batches WHERE id = v_item.partner_batch_id;
        IF FOUND THEN
          v_oversold := v_oversold + greatest(v_item.quantity - v_batch.available_quantity, 0);
          UPDATE public.ticket_batches
          SET available_quantity = greatest(available_quantity - v_item.quantity, 0)
          WHERE id = v_item.partner_batch_id;
          PERFORM public.after_batch_stock_change(v_item.partner_batch_id);
        END IF;
      END IF;
    END IF;

    v_tickets := public.issue_order_item_tickets(
      v_item.id, v_order.buyer_name, v_order.buyer_email, v_order.buyer_cpf, p_user_id, v_index
    );
    v_index := v_index + jsonb_array_length(v_tickets);
    v_issued := v_issued + jsonb_array_length(v_tickets);
  END LOOP;

  RETURN jsonb_build_object('issued', v_issued, 'oversold', v_oversold);
END;
$$;

-- ---------------------------------------------------------------------
-- 7. Permissões
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.issue_order_item_tickets(uuid, text, text, text, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_order_items(uuid, jsonb, text, text, text, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_order_items(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reissue_order_tickets(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_ticket_combo() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_order_item_tickets(uuid, text, text, text, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_order_items(uuid, jsonb, text, text, text, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_order_items(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.reissue_order_tickets(uuid, uuid) TO service_role;

COMMENT ON TABLE public.ticket_combos IS 'Combos promocionais (Evento 1 + Evento X): estoque e preço próprios; com emissão automática, cada unidade gera também um ingresso do evento parceiro e baixa o estoque do lote parceiro.';
COMMENT ON COLUMN public.ticket_combos.auto_generate_partner_ticket IS 'true: gera o 2º ingresso (evento/lote parceiro) automaticamente; false: 1 ingresso com partner_instructions.';
COMMENT ON COLUMN public.order_items.item_type IS 'batch (lote avulso) ou combo. Itens de combo guardam a configuração do combo no momento da compra.';
COMMENT ON COLUMN public.tickets.combo_title IS 'Título do combo que gerou o ingresso (selo COMBO na carteira e no scanner).';
COMMENT ON COLUMN public.tickets.partner_instructions IS 'Instruções de uso no parceiro (combo sem ingresso automático).';

NOTIFY pgrst, 'reload schema';
