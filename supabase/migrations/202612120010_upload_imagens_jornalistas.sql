-- Permite que jornalistas autenticados enviem banners e fotos das próprias notícias.
-- A política de inserção na tabela news continua validando author_id e pinned=false.
drop policy if exists "jornalista envia imagens de noticias" on storage.objects;
create policy "jornalista envia imagens de noticias"
on storage.objects for insert to authenticated
with check (bucket_id = 'anuncios' and public.e_jornalista());
