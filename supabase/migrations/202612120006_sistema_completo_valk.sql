-- Valkiria: cargos dinâmicos, clãs aliados, recrutamento, senhas múltiplas e aprovação por navegador.
create extension if not exists pgcrypto with schema extensions;

alter table public.site_config add column if not exists recruitment_enabled boolean not null default true;

create table if not exists public.custom_roles (
 id uuid primary key default gen_random_uuid(), name text not null unique check(char_length(name) between 2 and 24),
 color text not null default '#888888' check(color ~ '^#[0-9A-Fa-f]{6}$'),
 style text not null default 'solid' check(style in ('solid','outline','glow')),
 sort_order integer not null default 100, created_at timestamptz not null default now()
);

alter table public.members drop constraint if exists members_role_check;
create or replace function public.validar_cargo_membro() returns trigger language plpgsql set search_path='' as $$
begin
 if new.role not in ('Líder','Vice-líder','Oficial','Membro','Recruta') and not exists(select 1 from public.custom_roles where name=new.role) then
  raise exception 'Cargo não cadastrado.' using errcode='23514';
 end if;
 return new;
end; $$;
drop trigger if exists members_validar_cargo on public.members;
create trigger members_validar_cargo before insert or update of role on public.members for each row execute function public.validar_cargo_membro();

create table if not exists public.allied_clans (
 id uuid primary key default gen_random_uuid(), name text not null, tag text not null, image_path text,
 color text not null default '#d97706' check(color ~ '^#[0-9A-Fa-f]{6}$'), icon text not null default '⚔️',
 created_at timestamptz not null default now()
);
create table if not exists public.allied_members (
 id uuid primary key default gen_random_uuid(), clan_id uuid not null references public.allied_clans(id) on delete cascade,
 nick text not null check(nick ~ '^[A-Za-z0-9_.]{3,16}$'), role text not null default 'Membro', photo_path text,
 since date not null default current_date, unique(clan_id, nick)
);

-- Senhas compartilhadas múltiplas: armazenadas somente como hashes bcrypt.
create table if not exists public.member_passwords (
 id uuid primary key default gen_random_uuid(), label text not null default 'Senha', password_hash text not null,
 created_at timestamptz not null default now()
);
alter table public.member_passwords enable row level security;

create or replace function public.adicionar_senha_membros(p_label text,p_password text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not public.e_lider() then raise exception 'sem permissão' using errcode='42501'; end if;
 if char_length(p_password)<6 or char_length(p_password)>64 then raise exception 'senha inválida'; end if;
 insert into public.member_passwords(label,password_hash) values(left(coalesce(nullif(trim(p_label),''),'Senha'),40),extensions.crypt(p_password,extensions.gen_salt('bf')));
end; $$;
create or replace function public.listar_senhas_membros() returns table(id uuid,label text,created_at timestamptz)
language sql security definer set search_path='' as $$ select p.id,p.label,p.created_at from public.member_passwords p where public.e_lider() order by p.created_at desc; $$;
create or replace function public.remover_senha_membros(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$ begin if not public.e_lider() then raise exception 'sem permissão'; end if; delete from public.member_passwords where id=p_id; end; $$;
create or replace function public.validar_senha_site(p_password text) returns boolean
language plpgsql security definer set search_path='' as $$
declare ok boolean;
begin
 if auth.uid() is null then raise exception 'sessão necessária'; end if;
 select exists(select 1 from public.member_passwords where extensions.crypt(p_password,password_hash)=password_hash) into ok;
 if not ok then return false; end if;
 insert into public.site_users(user_id,role) values(auth.uid(),'membro') on conflict(user_id) do nothing;
 return true;
end; $$;

-- Pedido de autorização fica vinculado ao ID persistente da sessão anônima deste navegador.
create table if not exists public.access_requests (
 id uuid primary key default gen_random_uuid(), user_id uuid not null unique references auth.users(id) on delete cascade,
 nick text not null check(nick ~ '^[A-Za-z0-9_.]{3,16}$'), status text not null default 'pending' check(status in ('pending','approved','rejected')),
 created_at timestamptz not null default now()
);
alter table public.access_requests enable row level security;
drop policy if exists "browser cria proprio pedido" on public.access_requests;
create policy "browser cria proprio pedido" on public.access_requests for insert to authenticated with check(user_id=auth.uid() and status='pending');
drop policy if exists "browser le proprio pedido" on public.access_requests;
drop policy if exists "browser atualiza proprio pedido" on public.access_requests;
create policy "browser le proprio pedido" on public.access_requests for select to authenticated using(user_id=auth.uid());
create policy "browser atualiza proprio pedido" on public.access_requests for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid() and status='pending');
drop policy if exists "lider le pedidos" on public.access_requests;
create policy "lider le pedidos" on public.access_requests for select to authenticated using(public.e_lider());

create or replace function public.decidir_acesso_navegador(p_request_id uuid,p_aprovar boolean) returns void
language plpgsql security definer set search_path='' as $$
declare uid uuid;
begin
 if not public.e_lider() then raise exception 'sem permissão' using errcode='42501'; end if;
 select user_id into uid from public.access_requests where id=p_request_id and status='pending' for update;
 if uid is null then raise exception 'pedido não encontrado'; end if;
 update public.access_requests set status=case when p_aprovar then 'approved' else 'rejected' end where id=p_request_id;
 if p_aprovar then insert into public.site_users(user_id,role) values(uid,'membro') on conflict(user_id) do update set role='membro'; end if;
end; $$;

create or replace function public.revogar_acesso_navegador(p_user_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not public.e_lider() then raise exception 'sem permissão' using errcode='42501'; end if;
 delete from public.site_users where user_id=p_user_id and role='membro';
 update public.access_requests set status='rejected' where user_id=p_user_id;
end; $$;
revoke all on function public.revogar_acesso_navegador(uuid) from public,anon;
grant execute on function public.revogar_acesso_navegador(uuid) to authenticated;

alter table public.custom_roles enable row level security;
alter table public.allied_clans enable row level security;
alter table public.allied_members enable row level security;
drop policy if exists "membros leem cargos" on public.custom_roles;
create policy "membros leem cargos" on public.custom_roles for select to authenticated using(public.pode_ler());
drop policy if exists "lider gerencia cargos" on public.custom_roles;
create policy "lider gerencia cargos" on public.custom_roles for all to authenticated using(public.e_lider()) with check(public.e_lider());
drop policy if exists "membros leem aliados" on public.allied_clans;
create policy "membros leem aliados" on public.allied_clans for select to authenticated using(public.pode_ler());
drop policy if exists "lider gerencia aliados" on public.allied_clans;
create policy "lider gerencia aliados" on public.allied_clans for all to authenticated using(public.e_lider()) with check(public.e_lider());
drop policy if exists "membros leem membros aliados" on public.allied_members;
create policy "membros leem membros aliados" on public.allied_members for select to authenticated using(public.pode_ler());
drop policy if exists "lider gerencia membros aliados" on public.allied_members;
create policy "lider gerencia membros aliados" on public.allied_members for all to authenticated using(public.e_lider()) with check(public.e_lider());

create or replace function public.pode_ler() returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.site_users where user_id=auth.uid()); $$;
revoke all on function public.adicionar_senha_membros(text,text) from public,anon;
revoke all on function public.listar_senhas_membros() from public,anon;
revoke all on function public.remover_senha_membros(uuid) from public,anon;
revoke all on function public.validar_senha_site(text) from public,anon;
revoke all on function public.decidir_acesso_navegador(uuid,boolean) from public,anon;
grant execute on function public.adicionar_senha_membros(text,text) to authenticated;
grant execute on function public.listar_senhas_membros() to authenticated;
grant execute on function public.remover_senha_membros(uuid) to authenticated;
grant execute on function public.validar_senha_site(text) to authenticated;
grant execute on function public.decidir_acesso_navegador(uuid,boolean) to authenticated;

-- Leitura pública de imagens de aliados reutiliza o bucket de fotos; upload/replacement restrito ao líder.
insert into storage.buckets(id,name,public) values('fotos-membros','fotos-membros',true) on conflict(id) do update set public=true;
drop policy if exists "lider envia fotos membros aliados" on storage.objects;
create policy "lider envia fotos membros aliados" on storage.objects for insert to authenticated with check(bucket_id='fotos-membros' and public.e_lider());
drop policy if exists "lider apaga fotos membros aliados" on storage.objects;
create policy "lider apaga fotos membros aliados" on storage.objects for delete to authenticated using(bucket_id='fotos-membros' and public.e_lider());

do $$ begin alter publication supabase_realtime add table public.custom_roles; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.allied_clans; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.allied_members; exception when duplicate_object then null; end $$;
