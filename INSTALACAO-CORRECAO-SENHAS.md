# Correção das senhas e pedidos de acesso

1. No Supabase, abra **SQL Editor**.
2. Confirme que a migration `202612120006_sistema_completo_valk.sql` já foi executada.
3. Execute o conteúdo de `supabase/migrations/202612120008_corrigir_senhas_e_pedidos.sql`.
4. No Supabase, abra **Authentication → Sign In / Providers → Anonymous Sign-Ins** e ative **Allow anonymous sign-ins**. O site usa uma sessão anônima persistente para validar qualquer senha e vincular o pedido de acesso ao navegador.
5. Publique os arquivos atualizados do site.

A migration importa automaticamente o hash da senha atual da conta `membros@valkiria.clan` como senha padrão, se ela existir. As senhas adicionais cadastradas continuam independentes. A nova opção **Trocar senha padrão dos membros** substitui somente a senha padrão; não remove as senhas adicionais.

Se a conta compartilhada tiver outro e-mail, altere o endereço `membros@valkiria.clan` nos dois pontos da migration antes de executá-la.
