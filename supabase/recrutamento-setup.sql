-- 1) Execute primeiro a migration 202612120003_recrutamento.sql no SQL Editor.
-- 2) Depois substitua a URL abaixo pelo webhook criado no Discord e execute.
update public.site_private_config
set discord_webhook_url = 'COLE_A_URL_COMPLETA_DO_WEBHOOK_AQUI',
    updated_at = now()
where id = 1;

-- A URL não é acessível pela chave pública do site; somente a Edge Function
-- com SUPABASE_SERVICE_ROLE_KEY consegue ler esta tabela protegida por RLS.
