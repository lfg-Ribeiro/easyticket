-- Segurança (patch C — banco). Idempotente: pode rodar mais de uma vez.
-- Achados do Lovable cobertos aqui:
--   * "Any signed-in user can check another user's role" .... has_role só responde sobre a própria conta
--   * "Former event creators can still see daily/hourly sales totals",
--     "Removed collaborators keep their access" ............. acesso de produtor exige o cargo
--                                                               (organizer) além do vínculo com o evento
--   * e-mail fixo da conta master ........................... saem os últimos usos em
--                                                               can_manage_event_affiliates e no gatilho
--                                                               dos combos (o cargo admin já cobre)
-- Hoje todo dono de evento tem cargo de produtor ou admin: ninguém perde acesso que deveria ter.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) has_role: um usuário logado só consulta o PRÓPRIO cargo.
--    Todas as regras de acesso e funções do banco chamam has_role(auth.uid(), ...); o servidor
--    (service_role) e as funções internas rodam sem usuário logado (auth.uid() nulo) e continuam
--    podendo consultar qualquer conta.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT (auth.uid() IS NULL OR _user_id = auth.uid())
     AND EXISTS (
       SELECT 1 FROM public.user_roles
       WHERE user_id = _user_id AND role = _role
     )
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) Produtor = cargo organizer + vínculo com o evento (dono ou event_organizers).
--    Antes, quem criou o evento continuava vendo vendas, participantes e ingressos mesmo depois de
--    perder o cargo em Gestão de Acessos.
CREATE OR REPLACE FUNCTION public.is_event_organizer(_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(auth.uid(), 'admin')
      OR (
        public.has_role(auth.uid(), 'organizer')
        AND (
          EXISTS (SELECT 1 FROM public.events WHERE id = _event_id AND organizer_id = auth.uid())
          OR EXISTS (SELECT 1 FROM public.event_organizers WHERE event_id = _event_id AND user_id = auth.uid())
        )
      )
$$;
-- Marca usada pelo espelho drizzle_0001 para não recriar a versão antiga se for rodado de novo
COMMENT ON FUNCTION public.is_event_organizer(uuid) IS
  'security:roles-v1 — admin, ou produtor (cargo organizer) dono/vinculado ao evento';

CREATE OR REPLACE FUNCTION public.is_event_producer(_event_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT (public.has_role(auth.uid(), 'organizer') OR public.has_role(auth.uid(), 'admin')) THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.events e WHERE e.id = _event_id AND e.organizer_id = auth.uid()) THEN
    RETURN true;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.event_organizers eo
    WHERE eo.event_id = _event_id AND eo.user_id = auth.uid()
  );
END;
$$;

-- Ver o evento no painel: mesma regra (a parte "organizer_id = auth.uid()" sem cargo saiu)
DROP POLICY IF EXISTS "Organizers view own or linked events" ON public.events;
CREATE POLICY "Organizers view own or linked events" ON public.events FOR SELECT TO authenticated
  USING (public.is_event_organizer(id));

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Últimos usos do e-mail fixo da conta master
CREATE OR REPLACE FUNCTION public.can_manage_event_affiliates(_event_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  IF public.has_role(auth.uid(), 'admin') THEN
    RETURN true;
  END IF;
  RETURN public.is_event_producer(_event_id);
END;
$$;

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
    -- Só dá para baixar estoque/emitir ingresso de um evento que você também organiza (admin
    -- passa pelo cargo; chamadas do servidor, sem usuário logado, não passam por esta checagem).
    IF auth.uid() IS NOT NULL AND NOT public.is_event_organizer(NEW.partner_event_id) THEN
      RAISE EXCEPTION 'Você só pode vincular eventos que você organiza' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
