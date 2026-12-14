# Bot de gerenciamento VALKIRIA

Bot separado do site, feito com `discord.py`. Ele consulta candidaturas pendentes no Supabase, cria um canal privado para cada candidato e oferece comandos slash e painel interativo.

## 1. Preparar o Discord

1. Crie uma aplicação/bot em https://discord.com/developers/applications.
2. Em **Bot**, gere o token e guarde-o em segredo.
3. Em **OAuth2 → URL Generator**, selecione `bot` e `applications.commands`.
4. Permissões recomendadas: View Channels, Send Messages, Read Message History, Manage Channels, Manage Messages e Embed Links. Convide o bot ao servidor.
5. Ative **Server Members Intent** na página Bot.
6. No Discord, ative Modo Desenvolvedor e copie os IDs do servidor, da categoria de recrutamento e dos cargos autorizados.
7. Dê ao cargo do bot uma posição acima dos cargos que ele precisará gerenciar. O bot não precisa de Administrator.

## 2. Preparar Supabase

No SQL Editor, execute `supabase/migrations/202612120012_bot_recrutamento_discord.sql` depois das migrations 003 e 011. Em seguida, execute também `supabase/migrations/202612120013_cooldown_apos_entrega.sql`.

O bot usa a `SERVICE_ROLE_KEY` para acessar candidaturas e executar decisões. Essa chave ignora RLS: mantenha-a somente no servidor do bot, nunca no site, no navegador ou no GitHub.

## 3. Instalar e configurar

Dentro desta pasta:

```bash
py -m venv .venv
```

Windows:

```bash
.venv\\Scripts\\activate
py -m pip install -r requirements.txt
copy .env.example .env
```

Edite `.env` e preencha:

- `DISCORD_TOKEN`: token do bot.
- `DISCORD_GUILD_ID`: ID do servidor.
- `DISCORD_CATEGORY_ID`: ID da categoria em que os canais privados serão criados.
- `STAFF_ROLE_IDS`: IDs separados por vírgula dos cargos autorizados a ver/gerenciar candidaturas.
- `LOG_CHANNEL_ID`: opcional, canal de auditoria.
- `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`: dados do projeto Supabase.

Inicie com:

```bash
py bot.py
```

Mantenha o processo rodando em um computador/servidor ligado. O bot não é hospedado pelo GitHub Pages.

## 4. Fluxo de recrutamento

1. O candidato preenche o formulário do site e informa o @username exato da própria conta Discord (não o nome de exibição).
2. O candidato precisa estar dentro do servidor Discord da VALKIRIA.
3. Em até aproximadamente 12 segundos, o bot detecta a candidatura e cria um canal privado na categoria configurada.
4. Somente o candidato, o bot e os cargos de equipe configurados recebem acesso. `@everyone` não vê o canal.
5. A equipe decide dentro do Discord com `/recrutamento aceitar jogador:NICK` ou `/recrutamento recusar jogador:NICK`.
6. A aprovação registra o jogador na tabela `members` como `Recruta`. O canal passa a ser somente leitura para o candidato e permanece disponível para histórico.

O formulário verifica a participação no servidor antes de salvar a candidatura. Se o jogador sair do servidor depois do envio, o bot registra a falha e tenta novamente quando ele voltar.

## 5. Comandos

- `/recrutamento pendentes` — lista inscrições aguardando decisão.
- `/recrutamento aceitar jogador` — aprova e cadastra como Recruta.
- `/recrutamento recusar jogador` — recusa a inscrição.
- `/membro adicionar nick cargo` — adiciona membro.
- `/membro remover nick` — remove membro.
- `/membro cargo nick cargo` — altera cargo.
- `/painel_membros` — publica painel interativo com consulta da fila e atualização.

Somente membros com um dos cargos em `STAFF_ROLE_IDS` ou permissão Administrator podem usar ações administrativas.

## Segurança e limitações

- Nunca compartilhe o token do bot nem a chave service role.
- Não commite `.env`; ele já está no `.gitignore` desta pasta.
- O bot cria canais e gerencia dados do site, mas não atribui automaticamente cargos Discord após aprovação. A aprovação cadastra o membro no site como `Recruta`.
- A equipe deve validar que os IDs de cargos e categoria pertencem ao servidor correto.
- Para operação contínua, execute em VPS/servidor confiável com reinício automático e logs protegidos.


### Falha ao entregar o canal de recrutamento

O cooldown só é iniciado depois que o bot cria o canal privado e envia a mensagem de candidatura. Se a entrega falhar, a candidatura continua pendente, o motivo aparece nos logs e o bot tenta novamente após 60 segundos. Canais parcialmente criados são recuperados sem duplicar a mensagem inicial.


### Isenção de cooldown para líderes (modo de teste)

A isenção de cooldown é automática para contas autenticadas no site com nível **Líder** ou **Vice-líder**. O backend identifica a conta pela sessão do Supabase e consulta `site_users`; o navegador não pode ativar a isenção por conta própria. O bot respeita a marcação segura gravada na candidatura. Execute também a migration `202612120014_isencao_cooldown_lideres_site.sql`, publique novamente a Edge Function e reinicie o bot.


**Formulário do site:** o candidato informa o @username do Discord (por exemplo, `@usuario`). A Edge Function resolve esse nome para o ID real usando o bot e confirma a participação no servidor; o bot continua usando o ID interno para abrir o canal privado. Configure `DISCORD_BOT_TOKEN` e `DISCORD_GUILD_ID` também nos Secrets da Edge Function `recrutamento` no Supabase.


### Verificação de conta e falhas ao abrir canal

Na página **Supabase → Edge Functions → Secrets**, configure também:

- `DISCORD_BOT_TOKEN`: o mesmo token do bot (não coloque no JavaScript/site).
- `DISCORD_GUILD_ID`: o ID numérico do servidor VALKIRIA.

No Discord Developer Portal, abra a aplicação do bot → **Bot** → **Privileged Gateway Intents** e ative **Server Members Intent**. Sem isso, a verificação do @ pode retornar erro de acesso. O formulário compara o @username exato da conta e só grava a candidatura depois de confirmar que ela está no servidor.

Para criar canais, o cargo do bot precisa ter **Gerenciar canais** no servidor e **Ver canais** na categoria de recrutamento. Confira também `DISCORD_CATEGORY_ID` e todos os IDs em `STAFF_ROLE_IDS`. O bot registra o motivo exato no terminal e, se configurado, no `LOG_CHANNEL_ID`. Uma falha não apaga mais a candidatura: ela permanece pendente e o bot tenta novamente após 60 segundos, sem criar canais duplicados.

O convite exibido pelo formulário usa o link configurado no painel do site (Configurações → Botão de convite do Discord). Se esse campo estiver vazio, o site usa o convite público padrão da VALKIRIA.

### Cargo automático após aprovação

Defina também `MEMBER_ROLE_ID` no `.env` com o ID numérico do cargo que será atribuído ao candidato aprovado. O bot precisa da permissão **Gerenciar cargos**, e o cargo do bot deve estar acima do cargo de membro na hierarquia do servidor. O botão de aprovação no canal exige a permissão nativa **Administrador**.
