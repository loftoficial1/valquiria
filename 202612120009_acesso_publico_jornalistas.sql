-- VALKIRIA: navegação pública sem senha + permissões de jornalistas.
-- Execute depois das migrations anteriores, uma única vez.

-- Expande os papéis de autenticação sem alterar contas existentes.
alter table public.site_users drop constraint if exists site_users_role_check;
alter table public.site_users add constraint site_users_role_check
  check (role in ('lider','sublider','membro','jornalista'));

alter table public.news add column if not exists author_id uuid references auth.users(id) on delete set null;

create or replace function public.e_jornalista()
returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.site_users where user_id=auth.uid() and role='jornalista'); $$;
revoke all on function public.e_jornalista() from public, anon;
grant execute on function public.e_jornalista() to authenticated;

-- Leitura pública dos dados que compõem as páginas do clã.
grant select on public.members, public.news, public.site_config, public.custom_roles,
  public.allied_clans, public.allied_members to anon, authenticated;

drop policy if exists "publico le membros" on public.members;
create policy "publico le membros" on public.members for select to anon, authenticated using (true);
drop policy if exists "publico le anuncios" on public.news;
create policy "publico le anuncios" on public.news for select to anon, authenticated using (true);
drop policy if exists "publico le configuracoes" on public.site_config;
create policy "publico le configuracoes" on public.site_config for select to anon, authenticated using (true);
drop policy if exists "publico le cargos" on public.custom_roles;
create policy "publico le cargos" on public.custom_roles for select to anon, authenticated using (true);
drop policy if exists "publico le aliados" on public.allied_clans;
create policy "publico le aliados" on public.allied_clans for select to anon, authenticated using (true);
drop policy if exists "publico le membros aliados" on public.allied_members;
create policy "publico le membros aliados" on public.allied_members for select to anon, authenticated using (true);

-- Jornalistas podem criar notícias e editar/excluir apenas as próprias.
drop policy if exists "jornalista publica noticia" on public.news;
create policy "jornalista publica noticia" on public.news for insert to authenticated
  with check (public.e_jornalista() and author_id=auth.uid() and pinned=false);
drop policy if exists "jornalista edita propria noticia" on public.news;
create policy "jornalista edita propria noticia" on public.news for update to authenticated
  using (public.e_jornalista() and author_id=auth.uid())
  with check (public.e_jornalista() and author_id=auth.uid() and pinned=false);
drop policy if exists "jornalista remove propria noticia" on public.news;
create policy "jornalista remove propria noticia" on public.news for delete to authenticated
  using (public.e_jornalista() and author_id=auth.uid());

-- Conta de jornalista: criar primeiro em Authentication > Users e depois executar
-- INSERT INTO public.site_users(user_id,role)
-- SELECT id,'jornalista' FROM auth.users WHERE lower(email)=lower('EMAIL_DO_JORNALISTA')
-- ON CONFLICT(user_id) DO UPDATE SET role='jornalista';
