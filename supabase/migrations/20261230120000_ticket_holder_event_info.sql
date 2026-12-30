-- =====================================================================
-- Meus Ingressos: dados do evento sempre visíveis para quem tem ingresso
-- =====================================================================
-- Problema: a carteira busca os ingressos com um join em events, e o RLS de events só deixa
-- usuários comuns lerem eventos publicados e não excluídos ("Anyone can view published
-- events"). Quando o produtor despublica (ou exclui) um evento, quem já comprou continua com
-- o ingresso, mas o join volta vazio: o card aparece sem título, sem local, com
-- "Data a definir" e a imagem genérica.
--
-- Solução: uma função só de leitura que devolve os dados de exibição dos eventos em que o
-- usuário logado TEM ingresso (tickets.user_id = auth.uid()), publicados ou não.
--   * Não muda o RLS de events: a página pública do evento, a vitrine e o checkout continuam
--     enxergando só eventos publicados — despublicar ainda tira o evento do ar para venda.
--   * Só colunas de exibição (nada de organizador, pixel, taxas).
--   * anon não executa; cada usuário só vê eventos dos próprios ingressos.
-- Idempotente: CREATE OR REPLACE + REVOKE/GRANT.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.get_my_ticket_events()
RETURNS TABLE (
  id uuid,
  title text,
  description text,
  event_date date,
  event_time time,
  event_end_time time,
  location text,
  venue text,
  cover_image_url text,
  category text,
  slug text,
  published boolean,
  deleted_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    e.id, e.title, e.description, e.event_date, e.event_time, e.event_end_time,
    e.location, e.venue, e.cover_image_url, e.category, e.slug, e.published, e.deleted_at
  FROM public.events e
  WHERE auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.tickets t
      WHERE t.event_id = e.id AND t.user_id = auth.uid()
    );
$$;

REVOKE ALL ON FUNCTION public.get_my_ticket_events() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_ticket_events() TO authenticated, service_role;
