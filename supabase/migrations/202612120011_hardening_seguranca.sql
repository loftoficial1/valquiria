-- VALKIRIA: endurecimento adicional de segurança.
-- Execute depois de 202612120010_upload_imagens_jornalistas.sql.
-- Não apaga notícias, membros, contas ou imagens existentes.

-- 1) Armazenamento: somente JPEG, tamanho limitado e nomes não interpretáveis como HTML/SVG.
update storage.buckets
   set public = true,
       file_size_limit = 5242880,
       allowed_mime_types = array['image/jpeg']
 where id = 'anuncios';

update storage.buckets
   set public = true,
       file_size_limit = 5242880,
       allowed_mime_types = array['image/jpeg']
 where id = 'fotos-membros';

-- Jornalista só pode criar objetos JPEG em sua própria pasta: <auth.uid>/<32hex>.jpg.
-- Não recebe UPDATE/DELETE no storage. A liderança mantém as políticas próprias.
drop policy if exists "jornalista envia imagens de noticias" on storage.objects;
create policy "jornalista envia imagens jpeg proprias"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'anuncios'
  and public.e_jornalista()
  and name ~ ('^' || auth.uid()::text || '/[0-9a-f]{32}\.jpg$')
  and coalesce(metadata ->> 'mimetype', '') = 'image/jpeg'
);

-- Recria as policies da equipe para que uploads diretos também respeitem formato e caminho.
drop policy if exists "lideres enviam fotos de membros" on storage.objects;
drop policy if exists "lider envia fotos membros aliados" on storage.objects;
create policy "lideres enviam fotos jpeg"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'fotos-membros'
  and public.pode_gerenciar_fotos()
  and name ~ '^[0-9a-f]{32}\.jpg$'
  and coalesce(metadata ->> 'mimetype', '') = 'image/jpeg'
);

-- Upload e substituição de imagens de anúncios para líderes também são limitados ao JPEG.
drop policy if exists "lider troca imagens de anuncios" on storage.objects;
create policy "lider substitui imagens jpeg anuncios"
on storage.objects for update to authenticated
using (bucket_id = 'anuncios' and public.e_lider() and name ~ '^[0-9a-f]{32}\.jpg$')
with check (bucket_id = 'anuncios' and public.e_lider() and name ~ '^[0-9a-f]{32}\.jpg$' and coalesce(metadata ->> 'mimetype', '') = 'image/jpeg');
drop policy if exists "lider envia imagens de anuncios" on storage.objects;
create policy "lider envia imagens jpeg anuncios"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'anuncios'
  and public.e_lider()
  and name ~ '^[0-9a-f]{32}\.jpg$'
  and coalesce(metadata ->> 'mimetype', '') = 'image/jpeg'
);

-- 2) Proteção contra tentativa automatizada de adivinhar senha compartilhada.
-- O limite é por identidade autenticada do navegador; RLS impede leitura direta.
create table if not exists public.member_password_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  blocked_until timestamptz
);
alter table public.member_password_attempts enable row level security;
revoke all on public.member_password_attempts from public, anon, authenticated;

create or replace function public.validar_senha_site(p_password text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_attempts integer;
  v_blocked timestamptz;
  v_ok boolean := false;
begin
  if v_user is null then
    raise exception 'sessão necessária' using errcode = '28000';
  end if;

  if p_password is null or char_length(p_password) < 1 or char_length(p_password) > 64 then
    return false;
  end if;

  insert into public.member_password_attempts(user_id, window_started, attempts, blocked_until)
  values (v_user, now(), 1, null)
  on conflict (user_id) do update
    set window_started = case
          when public.member_password_attempts.window_started < now() - interval '15 minutes' then now()
          else public.member_password_attempts.window_started end,
        attempts = case
          when public.member_password_attempts.window_started < now() - interval '15 minutes' then 1
          else public.member_password_attempts.attempts + 1 end,
        blocked_until = case
          when public.member_password_attempts.blocked_until > now() then public.member_password_attempts.blocked_until
          when public.member_password_attempts.window_started < now() - interval '15 minutes' then null
          when public.member_password_attempts.attempts + 1 >= 10 then now() + interval '15 minutes'
          else null end
  returning attempts, blocked_until into v_attempts, v_blocked;

  if v_blocked is not null and v_blocked > now() then
    return false;
  end if;

  select exists (
    select 1 from public.member_passwords p
    where extensions.crypt(p_password, p.password_hash) = p.password_hash
  ) into v_ok;

  if v_ok then
    delete from public.member_password_attempts where user_id = v_user;
    insert into public.site_users(user_id, role)
    values (v_user, 'membro')
    on conflict (user_id) do nothing;
  end if;

  return v_ok;
end;
$$;
revoke all on function public.validar_senha_site(text) from public, anon;
grant execute on function public.validar_senha_site(text) to authenticated;

-- 3) Reforça as funções de autorização: não expõe tabelas privadas nem hashes.
revoke all on function public.e_jornalista() from public, anon;
grant execute on function public.e_jornalista() to authenticated;
revoke all on function public.meu_acesso() from public, anon;
grant execute on function public.meu_acesso() to authenticated;
revoke all on function public.e_lider() from public, anon;
grant execute on function public.e_lider() to authenticated;

-- 4) Garante que tabelas auxiliares de recrutamento continuem privadas.
alter table public.recruitment_applications enable row level security;
alter table public.recruitment_rate_limits enable row level security;
alter table public.site_private_config enable row level security;
revoke all on public.recruitment_applications from anon, authenticated;
revoke all on public.recruitment_rate_limits from anon, authenticated;
revoke all on public.site_private_config from anon, authenticated;
