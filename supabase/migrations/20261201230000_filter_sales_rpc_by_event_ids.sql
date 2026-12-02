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
  GROUP BY 1
  ORDER BY 1;
$$;