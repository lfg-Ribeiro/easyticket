-- Segurança: fecha a leitura pública de profiles e restringe a escrita no bucket event-covers.
-- Idempotente: pode rodar mais de uma vez.
--
-- 1) profiles
--    O banco de produção tinha a regra "Public profiles are viewable by everyone" (USING true,
--    para todos os papéis, inclusive anon). Ela não existe em nenhuma migration deste repositório
--    (foi criada fora dele) e expunha e-mail, CPF e telefone de todos os usuários a qualquer
--    visitante. Nenhum código depende dela:
--      - o front só lê o próprio perfil (auth_id = auth.uid()) -> "Users can view own profile";
--      - as Edge Functions leem com a service_role, que ignora RLS;
--      - as funções SQL que leem profiles (handle_new_user, transfer_ticket,
--        resolve_courtesy_holder, grant_admin_courtesy_tickets) são SECURITY DEFINER.
DROP POLICY IF EXISTS "Public profiles are viewable by everyone" ON public.profiles;

-- 2) storage.objects / bucket event-covers
--    Antes: qualquer usuário logado podia enviar, substituir e apagar qualquer capa, e qualquer
--    pessoa podia listar o bucket. Hoje só admin cria/edita eventos (drizzle_0002), então só admin
--    mexe nas capas. O bucket continua público: a URL pública da capa é servida sem passar por
--    RLS, então a vitrine, a página do evento e Meus Ingressos seguem mostrando as imagens.
--    A regra de SELECT fica só para admin (necessária para listar, substituir e apagar arquivos).
DROP POLICY IF EXISTS "Anyone can view event covers" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload event covers" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can update own event covers" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete own event covers" ON storage.objects;

DROP POLICY IF EXISTS "Admins can read event covers" ON storage.objects;
CREATE POLICY "Admins can read event covers" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'event-covers' AND public.has_role((SELECT auth.uid()), 'admin'));

DROP POLICY IF EXISTS "Admins can upload event covers" ON storage.objects;
CREATE POLICY "Admins can upload event covers" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'event-covers' AND public.has_role((SELECT auth.uid()), 'admin'));

DROP POLICY IF EXISTS "Admins can update event covers" ON storage.objects;
CREATE POLICY "Admins can update event covers" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'event-covers' AND public.has_role((SELECT auth.uid()), 'admin'))
  WITH CHECK (bucket_id = 'event-covers' AND public.has_role((SELECT auth.uid()), 'admin'));

DROP POLICY IF EXISTS "Admins can delete event covers" ON storage.objects;
CREATE POLICY "Admins can delete event covers" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'event-covers' AND public.has_role((SELECT auth.uid()), 'admin'));
