-- =====================================================================
-- Links personalizados de evento (slug): /event/pul_pari_ursanos
--
--   * events.slug                  -> texto único (sem diferenciar maiúsculas/minúsculas)
--   * slugify_event_title()        -> normaliza acentos, minúsculas, separadores com "_"
--   * generate_unique_event_slug() -> slug único a partir do título (sufixo -2, -3… em colisão)
--   * trigger set_event_slug()     -> gera/sanitiza o slug em INSERT/UPDATE
--
-- Regras:
--   * Os links antigos com UUID (/event/<uuid>) continuam funcionando: o app resolve id OU slug.
--   * Slug gerado automaticamente nunca falha por colisão (recebe sufixo -2, -3…).
--   * Slug informado manualmente é apenas sanitizado: se já existir, o índice único
--     devolve 23505 e o formulário mostra o erro (não trocamos em silêncio o link escolhido).
--   * Ao editar um evento, título novo NÃO muda o slug (links já divulgados continuam valendo).
--
-- Migration idempotente: pode rodar mais de uma vez (supabase db push ou SQL Editor).
-- =====================================================================

-- 1) Coluna
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS slug text;

-- 2) slugify: acentos -> ASCII, minúsculas, qualquer sequência fora de [a-z0-9_-] vira "_",
--    separadores repetidos são colapsados e as pontas aparadas. Pode devolver '' (só símbolos).
CREATE OR REPLACE FUNCTION public.slugify_event_title(input text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  s text;
BEGIN
  s := lower(coalesce(input, ''));
  s := replace(replace(replace(s, 'ß', 'ss'), 'æ', 'ae'), 'œ', 'oe');
  s := translate(s, 'áàâãäåāăąçćčďéèêëēėęěíìîïīįłñńňóòôõöøōőŕřśšşťúùûüūůűųýÿźżž', 'aaaaaaaaacccdeeeeeeeeiiiiiilnnnoooooooorrssstuuuuuuuuyyzzz');
  s := regexp_replace(s, '[^a-z0-9_-]+', '_', 'g');
  s := regexp_replace(s, '_{2,}', '_', 'g');
  s := regexp_replace(s, '-{2,}', '-', 'g');
  s := regexp_replace(s, '[_-]{2,}', '_', 'g');
  s := regexp_replace(s, '^[_-]+|[_-]+$', '', 'g');
  s := left(s, 80);
  s := regexp_replace(s, '[_-]+$', '', 'g');
  RETURN s;
END;
$$;

-- 3) Slug único a partir do título. SECURITY DEFINER para enxergar TODOS os eventos
--    (o RLS esconderia eventos não publicados de outros produtores e a colisão passaria batida).
CREATE OR REPLACE FUNCTION public.generate_unique_event_slug(p_title text, p_id uuid DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  base text;
  candidate text;
  suffix text;
  n int := 1;
BEGIN
  base := coalesce(nullif(public.slugify_event_title(p_title), ''), 'evento');
  -- um slug nunca pode parecer um UUID (o app distingue id de slug por esse formato)
  IF base ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    base := 'e_' || base;
  END IF;

  -- serializa a geração entre transações concorrentes (evita dois eventos com o mesmo slug)
  PERFORM pg_advisory_xact_lock(hashtext('public.events.slug'));

  candidate := base;
  LOOP
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.events e
      WHERE lower(e.slug) = candidate AND (p_id IS NULL OR e.id <> p_id)
    );
    n := n + 1;
    suffix := '-' || n::text;
    candidate := regexp_replace(left(base, 80 - length(suffix)), '[_-]+$', '', 'g') || suffix;
  END LOOP;

  RETURN candidate;
END;
$$;

-- 4) Backfill dos eventos existentes (inclusive os excluídos, para o link nunca ser reaproveitado).
--    O trigger de updated_at é pausado: preencher o slug não é uma "edição" do evento.
DO $$
DECLARE
  r record;
  paused boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM public.events WHERE slug IS NULL) THEN
    IF EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgrelid = 'public.events'::regclass AND tgname = 'update_events_updated_at' AND NOT tgisinternal
    ) THEN
      ALTER TABLE public.events DISABLE TRIGGER update_events_updated_at;
      paused := true;
    END IF;

    FOR r IN SELECT id, title FROM public.events WHERE slug IS NULL ORDER BY created_at, id LOOP
      UPDATE public.events SET slug = public.generate_unique_event_slug(r.title, r.id) WHERE id = r.id;
    END LOOP;

    IF paused THEN
      ALTER TABLE public.events ENABLE TRIGGER update_events_updated_at;
    END IF;
  END IF;
END;
$$;

-- 5) Formato e unicidade
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_slug_format_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_slug_format_check
  CHECK (
    slug IS NULL
    OR (
      slug ~ '^[a-z0-9][a-z0-9_-]*$'
      AND char_length(slug) <= 80
      AND slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS events_slug_lower_unique ON public.events (lower(slug));

-- 6) Trigger: gera o slug quando vazio, ou sanitiza o informado
CREATE OR REPLACE FUNCTION public.set_event_slug()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cleaned text;
BEGIN
  -- nada mudou: não mexe (atualizações comuns, como excluir ou pausar o evento)
  IF TG_OP = 'UPDATE' AND NEW.slug IS NOT NULL AND NEW.slug IS NOT DISTINCT FROM OLD.slug THEN
    RETURN NEW;
  END IF;

  IF NEW.slug IS NOT NULL AND btrim(NEW.slug) <> '' THEN
    cleaned := public.slugify_event_title(NEW.slug);
    IF cleaned ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      cleaned := 'e_' || cleaned;
    END IF;
    IF cleaned <> '' THEN
      NEW.slug := cleaned; -- informado: só sanitiza (duplicata => 23505 no índice único)
      RETURN NEW;
    END IF;
  END IF;

  -- vazio (ou só símbolos): atualização mantém o link atual; inserção gera do título
  IF TG_OP = 'UPDATE' AND OLD.slug IS NOT NULL THEN
    NEW.slug := OLD.slug;
  ELSE
    NEW.slug := public.generate_unique_event_slug(NEW.title, NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_set_event_slug ON public.events;
CREATE TRIGGER trg_set_event_slug
  BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.set_event_slug();

-- 7) Permissões (o Supabase concede EXECUTE a anon/authenticated por padrão)
REVOKE ALL ON FUNCTION public.generate_unique_event_slug(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_event_slug() FROM PUBLIC, anon, authenticated;

COMMENT ON COLUMN public.events.slug IS 'Link personalizado do evento (/event/<slug>). Único sem diferenciar maiúsculas; nunca tem formato de UUID.';

NOTIFY pgrst, 'reload schema';
