# Instalação dos novos sistemas Valkiria

1. Abra o Supabase do projeto e entre em **SQL Editor → New query**.
2. Execute o arquivo `supabase/migrations/202612120006_sistema_completo_valk.sql`.
3. Execute também `supabase/migrations/202612120007_fotos_membros_aliados.sql` para habilitar o campo de foto individual dos integrantes aliados.
4. No Supabase, abra **Authentication → Sign In / Providers** e habilite **Anonymous sign-ins**. Isso é necessário para os pedidos de acesso vinculados ao navegador e para as senhas múltiplas.
5. Entre no site com a conta de líder já cadastrada.
6. No painel, em **Senhas de acesso dos membros**, crie pelo menos uma senha. Você pode criar várias e remover qualquer uma individualmente. As senhas são armazenadas no banco somente como hashes bcrypt.
7. Para autorizar um navegador, a pessoa informa o nick e envia o pedido na tela de entrada. O líder aprova ou recusa no painel. A sessão aprovada permanece naquele navegador; limpar os dados do navegador ou trocar de dispositivo exige novo pedido.

## Recursos incluídos

- Gerenciamento de cargos personalizados, com cor e estilo da tag.
- Área de clãs aliados com lista de membros, cargos, tag e cor independente.
- Cadastro e remoção de clãs e membros aliados; imagem de cada clã e foto individual de cada integrante aliado podem ser substituídas pelo painel.
- Controle para ativar/desativar recrutamento; quando fechado, a página pública mostra “Infelizmente não estamos recrutando no momento”.
- Várias senhas de acesso dos membros, todas liberando a mesma área.
- Pedidos de autorização por navegador, aprovados ou recusados pela liderança.
- Painel do líder reorganizado com indicadores, cartões mais claros, melhor hierarquia visual e ajustes responsivos.
- Mantidos os recursos já existentes de fotos dos membros, anúncios, candidaturas, Supabase e painel do líder.

O cargo/sistema de jornalista foi deixado de fora, conforme solicitado. O ZIP contém o código e a migration; a migration e a ativação de Anonymous sign-ins precisam ser feitas no seu Supabase antes de usar os novos recursos.
