-- Valk Discord: vínculo de contas, recrutamento e tickets.
-- Compatível com o schema atual do site (public.members).

alter table public.members
  add column if not exists discord_user_id text;

create unique index if not exists members_discord_user_id_unico
  on public.members (discord_user_id)
  where discord_user_id is not null;

create table if not exists public.discord_tickets (
  id uuid primary key default gen_random_uuid(),
  channel_id text not null unique,
  opener_discord_id text not null,
  opener_tag text,
  subject text not null default 'Atendimento',
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by_discord_id text
);

create index if not exists discord_tickets_status_idx
  on public.discord_tickets (status, created_at desc);

alter table public.discord_tickets enable row level security;
-- Nenhuma policy para anon/authenticated: somente a Edge Function com service role acessa.
