# Site do clã Valkiria (VALK), versão Supabase

Site estático (HTML, CSS e JavaScript) do clã Valkiria, do servidor bawmc.net.
Os dados (membros, anúncios, link do Discord, senha dos membros e imagens) ficam no **Supabase**.
O site só mostra e envia esses dados.

## O que tem nesta pasta

| Caminho | Para que serve |
|---|---|
| `index.html` | Página principal |
| `css/estilo.css` | Visual (cores, fontes, animações) |
| `js/config.js` | **Você edita:** endereço e chave pública do seu projeto Supabase |
| `js/dados.js` | Validação dos dados e conversa com o Supabase |
| `js/app.js` | Telas, login, painel do líder, sons e configurações |
| `assets/` | Logos, ícones e favicon do kit |
| `supabase/schema.sql` | Tabelas, regras de acesso, bucket de imagens, tempo real e troca de senha |
| `supabase/seed.sql` | Dados atuais migrados (membro SeuNick e 2 anúncios de teste) |
| `supabase/imagens-migradas/` | As 3 imagens dos anúncios de teste |
| `testes/dados.test.js` | Testes automáticos da lógica (rodam sem internet) |
| `legado/valkiria-claude.html` | Versão antiga, que roda dentro do Claude. Não é necessária para o Supabase |

## Passo a passo

### 1. Criar o projeto
1. Entre em supabase.com e crie uma conta.
2. Clique em **New project**, escolha uma região próxima (por exemplo, São Paulo) e defina a senha do banco. Guarde essa senha.

### 2. Criar as tabelas e as regras
1. No menu lateral, abra **SQL Editor** e depois **New query**.
2. Cole o conteúdo de `supabase/schema.sql` e clique em **Run**.

### 3. Fechar o cadastro público
Em **Authentication**, procure a opção **Allow new users to sign up** (pode estar em *Sign In / Providers*) e desligue.
Assim ninguém cria conta sozinho. O banco já bloqueia contas sem permissão, mas é bom fechar também.

### 4. Criar as duas contas
Em **Authentication** → **Users** → **Add user** → **Create new user**:
- **Líder:** seu e-mail e uma senha forte. Marque **Auto Confirm User**.
- **Membros:** o e-mail `membros@valkiria.clan` e a senha que o clã vai usar (a senha atual é `valk2026`). Marque **Auto Confirm User**.

### 5. Ligar as contas e carregar os dados
1. Abra `supabase/seed.sql` e troque `seu-email@exemplo.com` pelo seu e-mail de líder (aparece na linha marcada com `TROQUE`).
2. Cole o arquivo no **SQL Editor** e clique em **Run**.
3. Se aparecer erro dizendo que o líder ou os membros não foram encontrados, confira o passo 4.

### 6. Enviar as imagens dos anúncios de teste
1. Abra **Storage** e entre no bucket **anuncios** (ele foi criado pelo `schema.sql`).
2. Envie os 3 arquivos de `supabase/imagens-migradas/` com **Upload**, sem renomear.
3. Se preferir pular este passo, os anúncios de teste aparecem sem imagem.

### 7. Ligar o site ao Supabase
1. Em **Project Settings** → **API**, copie a **Project URL** e a chave pública (**anon** ou **publishable**).
2. Abra `js/config.js` e cole esses valores em `SUPABASE_URL` e `SUPABASE_ANON_KEY`.
3. Confira se `MEMBER_EMAIL` é o e-mail da conta de membros.
4. **Nunca** use a chave **service_role** (ou **secret**) no site.

### 8. Publicar o site
Hospede a pasta inteira em um serviço de site estático, por exemplo:
- **GitHub Pages:** crie um repositório, envie os arquivos e ative o Pages na branch principal.
- **Netlify:** arraste a pasta para a área de publicação (Netlify Drop).
- **Cloudflare Pages:** conecte o repositório ou envie a pasta.

Para testar no seu computador, abra um terminal dentro desta pasta, rode `python3 -m http.server 8080` e acesse `http://localhost:8080`.

### 9. Testar
- Entre com a senha dos membros.
- Para abrir o painel do líder, toque **5 vezes rápidas** no emblema da fênix (no topo) ou na logo da tela de entrada. Depois, entre com o e-mail e a senha do líder.

## Como a segurança funciona

- **Leitura:** só as contas cadastradas na tabela `site_users` leem os dados. Quem não tem login não recebe nada do banco (regras RLS).
- **Escrita:** só o líder cria, altera e remove membros, anúncios, imagens, link do Discord e a senha dos membros. Essa regra é aplicada pelo banco, não pelo site. Mesmo quem mexer no código do navegador não consegue gravar.
- **Chave pública:** pode ficar no site, porque é pública por design. A chave **service_role** (ou **secret**) nunca deve aparecer em nenhum arquivo.
- **Anti-injeção de SQL:** o site não monta comandos SQL com texto digitado. O Supabase envia os dados como valores separados, e o banco ainda confere tamanho, formato, categorias e links. O site confere de novo antes de mostrar cada dado.
- **Anti-XSS:** todo texto é mostrado como texto puro. Um `<script>` digitado num anúncio aparece como texto e não é executado. Links só aceitam convites do Discord, e imagens só aceitam endereços do próprio bucket.
- **Imagens:** ficam num bucket público com nomes aleatórios. Quem tiver o endereço exato consegue ver a imagem. Por isso, não publique informação sensível dentro de anúncios.
- **Troca da senha dos membros:** feita pelo painel do líder, por uma função do banco. Quem já está logado continua logado até sair do site.

## Observações

- **Plano gratuito:** o Supabase pausa projetos gratuitos depois de uma semana sem uso. Para voltar, abra o painel do projeto e reative-o.
- **Biblioteca do Supabase:** o site carrega a `supabase-js` versão 2 pelo jsDelivr (no `index.html`). Se quiser travar uma versão exata, troque o link.
- **Site antigo:** o link publicado pelo Claude continua com os dados antigos e não se sincroniza com este. Depois de migrar, use este novo.
- **Outro líder:** crie a conta em Authentication → Users e rode no SQL Editor:
  `insert into public.site_users (user_id, role) select id, 'lider' from auth.users where email = 'novo@email.com' on conflict (user_id) do update set role = 'lider';`
- **Anúncios de teste:** para remover, entre no painel do líder, abra a seção Anúncios e clique em Remover.
- **Testes:** rode `npm test` (precisa do Node 18 ou mais novo). Os testes não usam internet.
