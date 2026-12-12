-- Corrige autenticação de membros, pedidos de acesso e troca da senha padrão.
-- Execute uma única vez no Supabase SQL Editor.

create extension if not exists pgcrypto with schema extensions;

alter table public.member_passwords
  add column if not exists is_default boolean not null default false;

-- Importa o hash da senha compartilhada já existente, preservando a senha atual.
insert into public.member_passwords(label, password_hash, is_default)
select 'Senha padrão', u.encrypted_password, true
from auth.users u
where lower(u.email) = lower('membros@valkiria.clan')
  and coalesce(u.encrypted_password, '') <> ''
  and not exists (select 1 from public.member_passwords p where p.is_default);

-- Garante apenas uma senha padrão.
create unique index if not exists member_passwords_one_default
  on public.member_passwords(is_default) where is_default = true;

create or replace function public.trocar_senha_padrao_membros(p_password text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.e_lider() then
    raise exception 'sem permissão' using errcode='42501';
  end if;
  if char_length(p_password) < 6 or char_length(p_password) > 64 then
    raise exception 'A senha precisa ter de 6 a 64 caracteres.' using errcode='P0001';
  end if;

  -- Mantém compatibilidade com o login antigo por e-mail/senha, se a conta existir.
  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now()
   where lower(email) = lower('membros@valkiria.clan');

  delete from public.member_passwords where is_default = true;
  insert into public.member_passwords(label, password_hash, is_default)
  values ('Senha padrão', extensions.crypt(p_password, extensions.gen_salt('bf')), true);
end;
$$;

create or replace function public.solicitar_acesso_navegador(p_nick text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then
    raise exception 'sessão necessária' using errcode='28000';
  end if;
  if p_nick !~ '^[A-Za-z0-9_.]{3,16}$' then
    raise exception 'Nick inválido' using errcode='22023';
  end if;
  insert into public.access_requests(user_id, nick, status, created_at)
  values(auth.uid(), p_nick, 'pending', now())
  on conflict(user_id) do update
    set nick = excluded.nick, status = 'pending', created_at = now();
end;
$$;

-- Garante execução das rotinas apenas por sessões autenticadas (inclui sessões anônimas Supabase).
revoke all on function public.trocar_senha_padrao_membros(text) from public, anon;
revoke all on function public.solicitar_acesso_navegador(text) from public, anon;
grant execute on function public.trocar_senha_padrao_membros(text) to authenticated;
grant execute on function public.solicitar_acesso_navegador(text) to authenticated;

-- A validação da senha precisa ser chamada após signInAnonymously().
revoke all on function public.validar_senha_site(text) from public, anon;
grant execute on function public.validar_senha_site(text) to authenticated;

-- A listagem dos pedidos continua protegida pelas políticas RLS já existentes.
grant select on public.access_requests to authenticated;
