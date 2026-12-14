-- Sistemas adicionais do bot VALKIRIA.
-- Execute depois das migrations 001, 003 e 012-014.
-- As tabelas ficam sem policies públicas: somente service_role (bot) acessa.

create table if not exists public.member_history (
  id uuid primary key default gen_random_uuid(),
  nick text not null,
  action text not null,
  details text not null default '',
  actor_discord_id text not null,
  created_at timestamptz not null default now()
);
create index if not exists member_history_nick_created_idx on public.member_history(lower(nick), created_at desc);

create table if not exists public.member_sanctions (
  id uuid primary key default gen_random_uuid(),
  nick text not null,
  discord_user_id text,
  kind text not null check (kind in ('Advertência','Timeout')),
  reason text not null,
  actor_discord_id text not null,
  created_at timestamptz not null default now()
);
create index if not exists member_sanctions_nick_created_idx on public.member_sanctions(lower(nick), created_at desc);

create table if not exists public.member_activity (
  discord_user_id text primary key,
  nick text not null,
  last_seen_at timestamptz not null default now(),
  message_count bigint not null default 0 check (message_count >= 0)
);

create table if not exists public.clan_events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  starts_at timestamptz not null,
  description text not null default '',
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.clan_goals (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  target integer not null check (target > 0),
  current integer not null default 0 check (current >= 0),
  completed boolean not null default false,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.clan_polls (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 5),
  active boolean not null default true,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.clan_poll_votes (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.clan_polls(id) on delete cascade,
  discord_user_id text not null,
  choice_index integer not null check (choice_index between 0 and 4),
  created_at timestamptz not null default now(),
  unique (poll_id, discord_user_id)
);

alter table public.member_history enable row level security;
alter table public.member_sanctions enable row level security;
alter table public.member_activity enable row level security;
alter table public.clan_events enable row level security;
alter table public.clan_goals enable row level security;
alter table public.clan_polls enable row level security;
alter table public.clan_poll_votes enable row level security;

-- Atualiza atividade sem armazenar o conteúdo de mensagens.
create or replace function public.record_member_activity(p_discord_user_id text, p_nick text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_discord_user_id is null or p_discord_user_id !~ '^[0-9]{17,20}$' then
    raise exception 'Discord ID inválido';
  end if;
  insert into public.member_activity(discord_user_id, nick, last_seen_at, message_count)
  values (p_discord_user_id, left(coalesce(p_nick, 'Membro'), 80), now(), 1)
  on conflict (discord_user_id) do update
    set nick = excluded.nick,
        last_seen_at = now(),
        message_count = public.member_activity.message_count + 1;
end;
$$;
revoke all on function public.record_member_activity(text,text) from public, anon, authenticated;
grant execute on function public.record_member_activity(text,text) to service_role;

-- Nenhuma policy para anon/authenticated é criada; o bot usa service_role.

-- Ao aprovar, também vincula o Discord caso o nick já existisse no cadastro.
create or replace function public.decide_recruitment_application_bot(
  p_id uuid, p_status text, p_discord_id text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  a public.recruitment_applications%rowtype;
begin
  if p_status not in ('approved', 'rejected') then raise exception 'status inválido'; end if;
  if p_discord_id is null or p_discord_id !~ '^[0-9]{17,20}$' then raise exception 'avaliador inválido'; end if;
  select * into a from public.recruitment_applications where id = p_id for update;
  if not found then raise exception 'candidatura não encontrada'; end if;
  if a.status <> 'pending' then raise exception 'esta candidatura já foi avaliada'; end if;

  if p_status = 'approved' then
    insert into public.members(nick, role, discord_user_id)
    values (a.nick, 'Recruta', a.discord_user_id)
    on conflict (lower(nick)) do update
      set discord_user_id = coalesce(public.members.discord_user_id, excluded.discord_user_id);
  end if;

  update public.recruitment_applications
     set status = p_status, reviewed_at = now(), reviewed_by_discord_id = p_discord_id
   where id = p_id;

  return jsonb_build_object('id', a.id, 'nick', a.nick,
    'discord_user_id', a.discord_user_id, 'status', p_status,
    'reason', a.reason, 'discord_channel_id', a.discord_channel_id);
end;
$$;
revoke all on function public.decide_recruitment_application_bot(uuid, text, text) from public, anon, authenticated;
grant execute on function public.decide_recruitment_application_bot(uuid, text, text) to service_role;
