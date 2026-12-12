-- Fotos personalizadas dos membros: somente líder e vice-líder podem alterar.

alter table public.members
  add column if not exists photo_path text;

-- Permite cadastrar contas de vice-líder sem conceder o painel completo do líder.
alter table public.site_users
  drop constraint if exists site_users_role_check;
alter table public.site_users
  add constraint site_users_role_check
  check (role in ('lider', 'sublider', 'membro'));

-- Bucket público para leitura das fotos; upload limitado a JPEG de até 5 MB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'fotos-membros',
  'fotos-membros',
  true,
  5242880,
  array['image/jpeg']
)
on conflict (id) do update set
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg'];

create or replace function public.pode_gerenciar_fotos()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.site_users su
    where su.user_id = auth.uid()
      and su.role in ('lider', 'sublider')
  );
$$;

revoke all on function public.pode_gerenciar_fotos() from public, anon;
grant execute on function public.pode_gerenciar_fotos() to authenticated;

-- Atualização isolada do caminho da foto: não abre permissão de edição dos outros campos.
create or replace function public.atualizar_foto_membro(
  p_member_id uuid,
  p_foto_path text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.pode_gerenciar_fotos() then
    raise exception 'Sem permissão para alterar fotos.' using errcode = '42501';
  end if;

  if p_foto_path is null or p_foto_path !~ '^[0-9a-f]{32}\.jpg$' then
    raise exception 'Caminho de foto inválido.' using errcode = '22023';
  end if;

  update public.members
     set photo_path = p_foto_path
   where id = p_member_id;

  if not found then
    raise exception 'Membro não encontrado.' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.atualizar_foto_membro(uuid, text) from public, anon;
grant execute on function public.atualizar_foto_membro(uuid, text) to authenticated;

-- Remover policies antigas com estes nomes torna a migration repetível.
drop policy if exists "fotos membros publicas" on storage.objects;
create policy "fotos membros publicas"
on storage.objects for select to public
using (bucket_id = 'fotos-membros');

drop policy if exists "lideres enviam fotos de membros" on storage.objects;
create policy "lideres enviam fotos de membros"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'fotos-membros'
  and public.pode_gerenciar_fotos()
  and name ~ '^[0-9a-f]{32}\.jpg$'
);

drop policy if exists "lideres removem fotos de membros" on storage.objects;
create policy "lideres removem fotos de membros"
on storage.objects for delete to authenticated
using (
  bucket_id = 'fotos-membros'
  and public.pode_gerenciar_fotos()
);
