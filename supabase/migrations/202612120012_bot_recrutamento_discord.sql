-- Integração do bot separado de recrutamento VALKIRIA.
-- Execute após as migrations 003 e 011.

alter table public.recruitment_applications
  add column if not exists discord_user_id text,
  add column if not exists discord_channel_id text,
  add column if not exists channel_created_at timestamptz,
  add column if not exists reviewed_by_discord_id text;

alter table public.recruitment_applications
  drop constraint if exists recruitment_applications_discord_user_id_check;
alter table public.recruitment_applications
  add constraint recruitment_applications_discord_user_id_check
  check (discord_user_id is null or discord_user_id ~ '^[0-9]{17,20}$');

create index if not exists recruitment_pending_bot_idx
  on public.recruitment_applications(status, created_at)
  where status = 'pending' and discord_channel_id is null;

-- Só service_role (usado pelo bot no servidor) pode decidir candidaturas.
create or replace function public.decide_recruitment_application_bot(
  p_id uuid, p_status text, p_discord_id text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  a public.recruitment_applications%rowtype;
begin
  if p_status not in ('approved', 'rejected') then
    raise exception 'status inválido';
  end if;
  if p_discord_id is null or p_discord_id !~ '^[0-9]{17,20}$' then
    raise exception 'avaliador inválido';
  end if;
  select * into a from public.recruitment_applications where id = p_id for update;
  if not found then raise exception 'candidatura não encontrada'; end if;
  if a.status <> 'pending' then raise exception 'esta candidatura já foi avaliada'; end if;

  if p_status = 'approved' then
    insert into public.members(nick, role, discord_user_id)
    values (a.nick, 'Recruta', a.discord_user_id)
    on conflict do nothing;
  end if;

  update public.recruitment_applications
     set status = p_status,
         reviewed_at = now(),
         reviewed_by_discord_id = p_discord_id
   where id = p_id;

  return jsonb_build_object('id', a.id, 'nick', a.nick,
    'discord_user_id', a.discord_user_id, 'status', p_status, 'reason', a.reason,
    'discord_channel_id', a.discord_channel_id);
end;
$$;

revoke all on function public.decide_recruitment_application_bot(uuid, text, text) from public, anon, authenticated;
grant execute on function public.decide_recruitment_application_bot(uuid, text, text) to service_role;

-- O bot também atualiza discord_channel_id com service_role. Nenhuma policy pública é criada.
