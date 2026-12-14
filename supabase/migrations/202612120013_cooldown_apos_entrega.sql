-- O cooldown só deve ser aplicado depois que o bot entregar a mensagem no canal privado.
alter table public.recruitment_applications
  add column if not exists ip_hash text;

create index if not exists recruitment_applications_ip_hash_idx
  on public.recruitment_applications(ip_hash)
  where ip_hash is not null;
