# Acesso público e jornalistas — VALKIRIA

## 1. Aplicar a atualização do banco

No Supabase, abra **SQL Editor → New query**, cole o conteúdo de `supabase/migrations/202612120009_acesso_publico_jornalistas.sql` e execute. Essa migration libera apenas leitura pública das informações do site e reserva as operações de escrita para os papéis autorizados.

## 2. Habilitar envio de banners e fotos

Execute também `supabase/migrations/202612120010_upload_imagens_jornalistas.sql` no **Supabase → SQL Editor**. Isso permite que jornalistas autenticados enviem banners e até três fotos por notícia para o bucket `anuncios`.

## 2. Criar uma conta de jornalista

1. No Supabase, abra **Authentication → Users → Add user**.
2. Informe o e-mail do jornalista e defina uma senha.
3. Copie o UUID do usuário criado.
4. No SQL Editor, execute o comando abaixo, substituindo o e-mail:

```sql
insert into public.site_users(user_id, role)
select id, 'jornalista' from auth.users
where lower(email) = lower('jornalista@exemplo.com')
on conflict (user_id) do update set role = 'jornalista';
```

O jornalista entra pelo botão **Jornalista** no canto inferior da tela usando esse e-mail e a senha cadastrada. Ele pode publicar notícias; não recebe acesso ao painel administrativo, membros, cargos, aliados ou configurações.

## 3. Remover acesso de um jornalista

```sql
delete from public.site_users
where role = 'jornalista'
  and user_id = (select id from auth.users where lower(email)=lower('jornalista@exemplo.com'));
```

## 4. Acesso de membros

A área pública de membros, aliados, anúncios e recrutamento não exige login. O acesso administrativo continua exigindo a conta de liderança e senha.
