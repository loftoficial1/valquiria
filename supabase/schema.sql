-- =====================================================================
-- VALKIRIA - esquema do banco no Supabase
-- Rode este arquivo inteiro no SQL Editor (New query → colar → Run).
-- Pode ser rodado de novo: usa "if not exists" e recria as regras.
-- Não apaga dados.
-- =====================================================================

-- 1) Extensão de criptografia (usada para trocar a senha dos membros)
create extension if not exists pgcrypto with schema extensions;

-- 2) Tabelas

-- Contas que podem usar o site. Cada conta é 'lider' ou 'membro'.
create table if not exists public.site_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('lider', 'sublider', 'membro'))
);

-- Membros do clã: nick, cargo e data de entrada.
create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  nick text not null check (nick ~ '^[A-Za-z0-9_.]{3,16}$'),
  role text not null default 'Membro'
    check (role in ('Líder', 'Vice-líder', 'Oficial', 'Membro', 'Recruta')),
  since date not null default current_date,
  photo_path text,
  created_at timestamptz not null default now()
);
create unique index if not exists members_nick_unico on public.members (lower(nick));

-- Anúncios do portal.
create table if not exists public.news (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 80),
  body text not null check (char_length(body) between 1 and 3000),
  category text not null default 'Aviso'
    check (category in ('Aviso', 'Evento', 'Guerra', 'Recrutamento')),
  pinned boolean not null default false,
  published_on date not null default current_date,
  banner_path text
    check (banner_path is null or banner_path ~ '^[A-Za-z0-9][A-Za-z0-9_/-]{0,120}\.jpg$'),
  images jsonb not null default '[]'::jsonb
    check (jsonb_typeof(images) = 'array' and jsonb_array_length(images) <= 3),
  created_at timestamptz not null default now()
);

-- Configurações do clã. É uma linha só (id = 1).
create table if not exists public.site_config (
  id integer primary key default 1 check (id = 1),
  discord_invite text
    check (discord_invite is null
           or discord_invite ~ '^https://(discord\.gg|discord\.com/invite)/[A-Za-z0-9-]{2,32}$'),
  updated_at timestamptz not null default now()
);
insert into public.site_config (id) values (1) on conflict (id) do nothing;

-- 3) Funções de acesso (as regras abaixo e o site usam estas funções)

-- Devolve o papel da conta logada: 'lider', 'membro' ou null (sem acesso).
create or replace function public.meu_acesso()
returns text
language sql stable security definer set search_path = ''
as $$
  select su.role from public.site_users su where su.user_id = auth.uid();
$$;

-- A conta logada está autorizada a ler o site?
create or replace function public.pode_ler()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.site_users su where su.user_id = auth.uid());
$$;

-- A conta logada é líder?
create or replace function public.e_lider()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.site_users su
    where su.user_id = auth.uid() and su.role = 'lider'
  );
$$;

-- Líderes e vice-líderes podem gerenciar fotos; demais operações continuam restritas.
create or replace function public.pode_gerenciar_fotos()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.site_users su
    where su.user_id = auth.uid() and su.role in ('lider', 'sublider')
  );
$$;

create or replace function public.atualizar_foto_membro(p_member_id uuid, p_foto_path text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not public.pode_gerenciar_fotos() then
    raise exception 'Sem permissão para alterar fotos.' using errcode = '42501';
  end if;
  if p_foto_path is null or p_foto_path !~ '^[0-9a-f]{32}\.jpg$' then
    raise exception 'Caminho de foto inválido.' using errcode = '22023';
  end if;
  update public.members set photo_path = p_foto_path where id = p_member_id;
  if not found then raise exception 'Membro não encontrado.' using errcode = 'P0002'; end if;
end;
$$;
revoke all on function public.pode_gerenciar_fotos() from public, anon;
grant execute on function public.pode_gerenciar_fotos() to authenticated;
revoke all on function public.atualizar_foto_membro(uuid, text) from public, anon;
grant execute on function public.atualizar_foto_membro(uuid, text) to authenticated;

-- 4) Regras de acesso (RLS). Sem regra, ninguém lê nem escreve.
alter table public.site_users enable row level security;
alter table public.members enable row level security;
alter table public.news enable row level security;
alter table public.site_config enable row level security;

-- Cada conta enxerga só o próprio registro (o site usa isso para saber o nível de acesso).
drop policy if exists "ver o proprio acesso" on public.site_users;
create policy "ver o proprio acesso" on public.site_users
  for select to authenticated
  using (user_id = auth.uid());

-- Membros: contas autorizadas leem; só o líder escreve.
drop policy if exists "contas autorizadas leem membros" on public.members;
create policy "contas autorizadas leem membros" on public.members
  for select to authenticated
  using (public.pode_ler());

drop policy if exists "lider cria membros" on public.members;
create policy "lider cria membros" on public.members
  for insert to authenticated
  with check (public.e_lider());

drop policy if exists "lider altera membros" on public.members;
create policy "lider altera membros" on public.members
  for update to authenticated
  using (public.e_lider())
  with check (public.e_lider());

drop policy if exists "lider remove membros" on public.members;
create policy "lider remove membros" on public.members
  for delete to authenticated
  using (public.e_lider());

-- Anúncios: mesma lógica.
drop policy if exists "contas autorizadas leem anuncios" on public.news;
create policy "contas autorizadas leem anuncios" on public.news
  for select to authenticated
  using (public.pode_ler());

drop policy if exists "lider cria anuncios" on public.news;
create policy "lider cria anuncios" on public.news
  for insert to authenticated
  with check (public.e_lider());

drop policy if exists "lider altera anuncios" on public.news;
create policy "lider altera anuncios" on public.news
  for update to authenticated
  using (public.e_lider())
  with check (public.e_lider());

drop policy if exists "lider remove anuncios" on public.news;
create policy "lider remove anuncios" on public.news
  for delete to authenticated
  using (public.e_lider());

-- Configurações (link do Discord): contas autorizadas leem; só o líder altera.
drop policy if exists "contas autorizadas leem configuracoes" on public.site_config;
create policy "contas autorizadas leem configuracoes" on public.site_config
  for select to authenticated
  using (public.pode_ler());

drop policy if exists "lider altera configuracoes" on public.site_config;
create policy "lider altera configuracoes" on public.site_config
  for update to authenticated
  using (public.e_lider())
  with check (public.e_lider());

-- 5) Imagens dos anúncios: bucket público para leitura (os endereços são aleatórios).
--    Só o líder envia, troca e apaga.
insert into storage.buckets (id, name, public) values ('anuncios', 'anuncios', true)
on conflict (id) do update set public = true;

drop policy if exists "lider envia imagens de anuncios" on storage.objects;
create policy "lider envia imagens de anuncios" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'anuncios' and public.e_lider());

drop policy if exists "lider troca imagens de anuncios" on storage.objects;
create policy "lider troca imagens de anuncios" on storage.objects
  for update to authenticated
  using (bucket_id = 'anuncios' and public.e_lider())
  with check (bucket_id = 'anuncios' and public.e_lider());

drop policy if exists "lider apaga imagens de anuncios" on storage.objects;
create policy "lider apaga imagens de anuncios" on storage.objects
  for delete to authenticated
  using (bucket_id = 'anuncios' and public.e_lider());

-- 6) Tempo real: o site é avisado quando algo muda (sem precisar atualizar a página)
do $$ begin
  alter publication supabase_realtime add table public.members;
exception when duplicate_object then null;
end $$;

do $$ begin
  alter publication supabase_realtime add table public.news;
exception when duplicate_object then null;
end $$;

do $$ begin
  alter publication supabase_realtime add table public.site_config;
exception when duplicate_object then null;
end $$;

-- 7) Troca da senha compartilhada dos membros. Só o líder consegue chamar esta função.
create or replace function public.trocar_senha_membros(nova_senha text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.e_lider() then
    raise exception 'sem permissão';
  end if;
  if char_length(nova_senha) < 6 or char_length(nova_senha) > 64 then
    raise exception 'a senha precisa ter de 6 a 64 caracteres';
  end if;
  update auth.users
     set encrypted_password = extensions.crypt(nova_senha, extensions.gen_salt('bf')),
         updated_at = now()
   where id in (select su.user_id from public.site_users su where su.role = 'membro');
end;
$$;

revoke all on function public.trocar_senha_membros(text) from public, anon;
grant execute on function public.trocar_senha_membros(text) to authenticated;

-- Pronto. Próximos passos (veja o README): criar as contas em Authentication → Users
-- e depois rodar o arquivo supabase/seed.sql.
