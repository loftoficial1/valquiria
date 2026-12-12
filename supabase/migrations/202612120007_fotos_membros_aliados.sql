-- Garante que cada integrante de um clã aliado possa ter uma foto própria.
-- O upload e a alteração continuam restritos a contas de líder pelo RLS
-- já definido na migration 202612120006_sistema_completo_valk.sql.
alter table public.allied_members
  add column if not exists photo_path text;
