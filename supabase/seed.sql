-- =====================================================================
-- VALKIRIA - dados iniciais (migração do site antigo)
-- Rode DEPOIS do schema.sql e DEPOIS de criar as contas em
-- Authentication → Users (líder e membros). Troque o e-mail do líder abaixo.
-- Pode ser rodado de novo: não duplica os dados.
-- =====================================================================

-- 1) Liga as contas criadas ao papel delas no site
insert into public.site_users (user_id, role)
select id, 'membro' from auth.users where email = 'membros@valkiria.clan'
on conflict (user_id) do update set role = excluded.role;

insert into public.site_users (user_id, role)
select id, 'lider' from auth.users where email = 'loftoficial1@gmail.com'  -- TROQUE pelo seu e-mail de líder
on conflict (user_id) do update set role = excluded.role;

do $$
begin
  if not exists (select 1 from public.site_users where role = 'lider') then
    raise exception 'Líder não encontrado. Crie a conta do líder em Authentication → Users e troque o e-mail neste arquivo.';
  end if;
  if not exists (select 1 from public.site_users where role = 'membro') then
    raise exception 'Conta de membros não encontrada. Crie membros@valkiria.clan em Authentication → Users.';
  end if;
end $$;

-- 2) Membros atuais
insert into public.members (nick, role, since) values ('SeuNick', 'Líder', '2026-12-10') on conflict do nothing;

-- 3) Anúncios de teste migrados (as imagens estão em supabase/imagens-migradas)
insert into public.news (id, title, body, category, pinned, published_on, banner_path, images, created_at) values
('b7a25ae5-af57-5aee-adc1-c6b82c1a9bfe', 'TESTE 123', 'Teste', 'Aviso', false, '2026-12-10', '1d009d1c1cd711a0447a70ef95b2cb6e.jpg', '[{"path": "2b14185101d914fcf2d8cb12c3b60aac.jpg", "caption": "EEE", "pos": 0}]', '2026-12-10T20:38:28.652+00:00'),
('6625cd33-01cf-597b-bedb-d7219049a670', 'TESTE 123', 'ETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETTETETETT', 'Evento', false, '2026-12-10', null, '[{"path": "29b9f81e727faee035ee3ad63b4c3566.jpg", "caption": "ETETETTETETETTETETETTETETETTETETETT", "pos": 0}]', '2026-12-10T20:39:38.212+00:00')
on conflict (id) do nothing;
