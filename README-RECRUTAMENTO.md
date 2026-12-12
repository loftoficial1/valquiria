# Recrutamento Valkiria

## O que foi adicionado
- Aba pública **Recrutamento**, disponível mesmo antes do login de membros.
- Formulário com nick Minecraft, Discord e motivo para entrar.
- Candidaturas guardadas em `public.recruitment_applications`.
- Painel do líder com aprovação e recusa.
- Ao aprovar, o nick é cadastrado automaticamente em `public.members` como `Recruta`.
- Webhook do Discord para nova candidatura, aprovação e recusa.
- Limite de uma candidatura por IP hash a cada 24 horas e campo honeypot.

## Instalação no Supabase
1. No SQL Editor, abra `supabase/INSTALAR-RECRUTAMENTO.sql`, substitua `COLE_A_URL_COMPLETA_DO_WEBHOOK_AQUI` pela URL real do webhook e execute o arquivo inteiro. Ele cria as tabelas, regras e função SQL e salva o webhook.
3. Na raiz do projeto (pasta que contém `supabase/`), publique:

```bash
supabase functions deploy recrutamento
```

A função utiliza os secrets padrão `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` disponíveis no ambiente das Supabase Edge Functions. Não coloque a service role key no JavaScript do site.

## Teste
1. Abra o site sem fazer login e clique em **Recrutamento**.
2. Envie uma candidatura de teste com nick válido, Discord e motivo com pelo menos 20 caracteres.
3. Confira a linha em `Table Editor > recruitment_applications` e a notificação no Discord.
4. Entre com a conta de líder (cinco toques rápidos no emblema/logo), abra o painel e aprove ou recuse.
5. Ao aprovar, confira o nick em `Table Editor > members` e a notificação no Discord.

A URL do webhook fica em `public.site_private_config`, tabela com RLS ativado e sem policies para `anon`/`authenticated`. A Edge Function é a única parte que lê esse segredo usando service role.
