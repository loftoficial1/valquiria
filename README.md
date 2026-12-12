

## Sistemas adicionais (cargos, aliados, senhas e autorização por navegador)

Depois do schema base e das migrations anteriores, execute `supabase/migrations/202612120006_sistema_completo_valk.sql` no SQL Editor. Em seguida habilite **Authentication → Sign In / Providers → Anonymous sign-ins**. Consulte `FICHA-INSTALACAO-NOVOS-SISTEMAS.md` para o passo a passo. O sistema de jornalista foi deliberadamente deixado de fora.


Para fotos individuais dos integrantes dos clãs aliados, execute também `supabase/migrations/202612120007_fotos_membros_aliados.sql` depois da migration 006. No painel do líder, cada integrante aliado terá os botões **Adicionar foto** ou **Trocar foto**.

## Acesso público e jornalistas

Para a versão com área pública sem senha e login separado de jornalista, execute também `supabase/migrations/202612120009_acesso_publico_jornalistas.sql`. O passo a passo para criar contas de jornalista está em `JORNALISTAS-E-ACESSO-PUBLICO.md`.
