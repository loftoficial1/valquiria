-- Valkiria: candidaturas públicas, revisão pela liderança e webhook privado.
create table if not exists public.recruitment_applications (
  id uuid primary key default gen_random_uuid(),
  nick text not null check (nick ~ '^[A-Za-z0-9_.]{3,16}$'),
  discord text not null check (char_length(discord) between 2 and 80),
  reason text not null check (char_length(reason) between 20 and 700),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null
);
create index if not exists recruitment_applications_status_created_idx
  on public.recruitment_applications(status, created_at desc);
create unique index if not exists recruitment_pending_nick_unique
  on public.recruitment_applications(lower(nick)) where status = 'pending';

-- Armazena somente o hash do IP, nunca o endereço IP em texto puro.
create table if not exists public.recruitment_rate_limits (
  ip_hash text primary key,
  last_submission timestamptz not null default now()
);

-- A URL do webhook fica no banco, mas sem acesso anon/authenticated.
create table if not exists public.site_private_config (
  id integer primary key default 1 check (id = 1),
  discord_webhook_url text,
  updated_at timestamptz not null default now()
);
insert into public.site_private_config(id) values (1) on conflict (id) do nothing;

alter table public.recruitment_applications enable row level security;
alter table public.recruitment_rate_limits enable row level security;
alter table public.site_private_config enable row level security;
-- Sem policies públicas: somente a Edge Function com service role acessa estas tabelas.

create or replace function public.decide_recruitment_application(
  p_id uuid, p_status text, p_reviewed_by uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  a public.recruitment_applications%rowtype;
begin
  if p_status not in ('approved', 'rejected') then
    raise exception 'status inválido';
  end if;
  select * into a from public.recruitment_applications where id = p_id for update;
  if not found then raise exception 'candidatura não encontrada'; end if;
  if a.status <> 'pending' then raise exception 'esta candidatura já foi avaliada'; end if;

  if p_status = 'approved' then
    insert into public.members(nick, role) values (a.nick, 'Recruta')
    on conflict do nothing;
  end if;

  update public.recruitment_applications
     set status = p_status, reviewed_at = now(), reviewed_by = p_reviewed_by
   where id = p_id;
  return jsonb_build_object('id', a.id, 'nick', a.nick, 'discord', a.discord,
    'status', p_status, 'reason', a.reason);
end;
$$;
revoke all on function public.decide_recruitment_application(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.decide_recruitment_application(uuid, text, uuid) to service_role;

-- ============================================================
-- CONFIGURE A URL DO WEBHOOK: substitua o texto abaixo antes de executar.
-- ============================================================
update public.site_private_config
set discord_webhook_url = 'COLE_A_URL_COMPLETA_DO_WEBHOOK_AQUI',
    updated_at = now()
where id = 1;
