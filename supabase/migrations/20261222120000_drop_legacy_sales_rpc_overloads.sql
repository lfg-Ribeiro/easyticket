-- =====================================================================
-- Bloco 1 — remove as sobrecargas legadas (2 argumentos) de get_sales_by_day / get_sales_by_hour
-- =====================================================================
-- As versões (start_date, end_date) vêm de 20260224183311. A 20261201230000 criou as versões
-- com p_event_ids uuid[] DEFAULT NULL — e, como o CREATE OR REPLACE com outra lista de argumentos
-- cria uma função NOVA, as duas ficaram no banco:
--   * uma chamada RPC só com (start_date, end_date) fica ambígua no PostgREST (PGRST203);
--   * a versão antiga (SECURITY DEFINER, soma total_amount de TODA a plataforma, sem checagem
--     de quem chama) continuava exposta.
--
-- Chamadores verificados antes de remover (zero chamadas à versão de 2 argumentos):
--   * src/components/organizer/SalesChart.tsx — único chamador, sempre com os 3 argumentos nomeados
--     (start_date, end_date, p_event_ids);
--   * nenhuma Edge Function (supabase/functions/*) chama get_sales_by_*;
--   * src/integrations/supabase/types.ts só conhece a assinatura de 3 argumentos.
--
-- Idempotente: DROP FUNCTION IF EXISTS (rodar de novo não faz nada).
-- =====================================================================
DROP FUNCTION IF EXISTS public.get_sales_by_day(timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.get_sales_by_hour(timestamptz, timestamptz);
