-- Permite que jornalistas autenticados enviem somente JPEGs para a própria pasta.
-- A migration 202612120011 reforça também os limites globais do bucket.
drop policy if exists "jornalista envia imagens de noticias" on storage.objects;
drop policy if exists "jornalista envia imagens jpeg proprias" on storage.objects;
create policy "jornalista envia imagens jpeg proprias"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'anuncios'
  and public.e_jornalista()
  and name ~ ('^' || auth.uid()::text || '/[0-9a-f]{32}\.jpg$')
  and coalesce(metadata ->> 'mimetype', '') = 'image/jpeg'
);
