-- =====================================================================
-- Bloco 1 (hardening) — get_sales_by_day / get_sales_by_hour só devolvem vendas que o
-- chamador pode ver
-- =====================================================================
-- Antes: as versões de 3 argumentos (20261201230000) são SECURITY DEFINER e não checam quem
-- chama. Qualquer pessoa com a chave pública (anon) — inclusive sem login — podia chamar
-- /rest/v1/rpc/get_sales_by_day com p_event_ids = NULL (ou com ids de outros produtores) e ler
-- ingressos vendidos e receita de TODOS os eventos da plataforma.
--
-- Agora cada pedido só entra na soma se o chamador puder ver o evento no painel — a mesma regra
-- do RLS de orders/events:
--   * vê tudo: service_role, donos da plataforma — inclusive a conta master — com e-mail
--     confirmado (is_platform_owner) e admins (is_platform_admin);
--   * produtor: só eventos que criou ou aos quais está vinculado (is_event_organizer).
-- p_event_ids continua funcionando como filtro (interseção com o que o chamador pode ver).
-- O painel não muda: o SalesChart já envia p_event_ids com os eventos visíveis para cada perfil.
-- anon perde EXECUTE. No SQL Editor (sem JWT) a função devolve vazio — para conferir lá, rode
--   select set_config('request.jwt.claims', '{"role":"service_role"}', true);
-- na mesma transação antes da consulta.
--
-- Mesma assinatura, mesmo retorno e mesmos cálculos (receita = subtotal, sem a taxa; cortesias
-- não entram porque não geram pedido). Idempotente: CREATE OR REPLACE + REVOKE/GRANT.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.get_sales_by_day(
  start_date timestamptz,
  end_date timestamptz,
  p_event_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  sale_date date,
  tickets_sold bigint,
  revenue numeric
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (o.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS sale_date,
    COALESCE(SUM(o.quantity), 0)::bigint AS tickets_sold,
    COALESCE(
      SUM(
        COALESCE(
          o.subtotal,
          o.total_amount - COALESCE(o.platform_fee, o.service_fee, 0)
        )
      ),
      0
    ) AS revenue
  FROM public.orders o
  WHERE o.payment_status IN ('confirmed', 'paid')
    AND o.created_at >= start_date
    AND o.created_at <= end_date
    AND (p_event_ids IS NULL OR o.event_id = ANY(p_event_ids))
    AND (
      (SELECT COALESCE(
         COALESCE(auth.jwt() ->> 'role', '') = 'service_role'
         OR public.is_platform_owner()
         OR public.is_platform_admin(),
         false))
      OR o.event_id IN (SELECT e.id FROM public.events e WHERE public.is_event_organizer(e.id))
    )
  GROUP BY 1
  ORDER BY 1;
$$;

CREATE OR REPLACE FUNCTION public.get_sales_by_hour(
  start_date timestamptz,
  end_date timestamptz,
  p_event_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  sale_hour int,
  tickets_sold bigint,
  revenue numeric
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    EXTRACT(HOUR FROM (o.created_at AT TIME ZONE 'America/Sao_Paulo'))::int AS sale_hour,
    COALESCE(SUM(o.quantity), 0)::bigint AS tickets_sold,
    COALESCE(
      SUM(
        COALESCE(
          o.subtotal,
          o.total_amount - COALESCE(o.platform_fee, o.service_fee, 0)
        )
      ),
      0
    ) AS revenue
  FROM public.orders o
  WHERE o.payment_status IN ('confirmed', 'paid')
    AND o.created_at >= start_date
    AND o.created_at <= end_date
    AND (p_event_ids IS NULL OR o.event_id = ANY(p_event_ids))
    AND (
      (SELECT COALESCE(
         COALESCE(auth.jwt() ->> 'role', '') = 'service_role'
         OR public.is_platform_owner()
         OR public.is_platform_admin(),
         false))
      OR o.event_id IN (SELECT e.id FROM public.events e WHERE public.is_event_organizer(e.id))
    )
  GROUP BY 1
  ORDER BY 1;
$$;

REVOKE ALL ON FUNCTION public.get_sales_by_day(timestamptz, timestamptz, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_sales_by_hour(timestamptz, timestamptz, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_by_day(timestamptz, timestamptz, uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_sales_by_hour(timestamptz, timestamptz, uuid[]) TO authenticated, service_role;
