-- Marca no registro se a candidatura foi enviada por uma conta de liderança autenticada no site.
-- O valor é calculado exclusivamente pela Edge Function, consultando site_users.
alter table public.recruitment_applications
  add column if not exists cooldown_exempt boolean not null default false;
