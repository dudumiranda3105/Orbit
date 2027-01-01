# Perfis do Orbit no Supabase

## Aplicar no painel

As políticas antigas `profiles_select_own`, `profiles_insert_own` e `profiles_update_own` são substituídas se corresponderem às regras de acesso ao próprio perfil verificadas no SQL. O cliente perde o INSERT direto. Confira se outros aplicativos dependem dele antes de aplicar. O gatilho cria os perfis e o Orbit usa PATCH para editar.

1. Abra o projeto correto no Supabase. Se já houver uma tabela profiles, confira as colunas, as restrições e os gatilhos antes de continuar. Faça um backup. A migração não converte tabelas antigas de formato diferente.
2. Entre em SQL Editor, escolha New query e cole o conteúdo inteiro de [0001_profiles.sql](../supabase/migrations/0001_profiles.sql).
3. Clique em Run uma vez. Se aparecer um erro sobre políticas existentes, revise as regras antes de tentar de novo. Não apague políticas sem entender quem depende delas.
4. O Orbit usa a chave pública. Nunca coloque a chave service_role no app.

A migração cria um perfil por usuário, inclusive para cadastros antigos. Se um nome já estiver ocupado, o novo perfil começa sem nome. O usuário pode escolher outro depois. Apagar o usuário em Auth apaga seu perfil.

## Conferir o acesso

Em Table Editor, abra public.profiles e confira se RLS está ligado. Em Policies devem aparecer apenas orbit_read_self e orbit_update_self, para authenticated. A primeira permite ler o próprio perfil. A segunda permite editar apenas o nome e a bio da própria conta. Não crie uma política para anon.

Para conferir pelo SQL Editor, rode [check_profiles.sql](../supabase/check_profiles.sql). Ele só consulta permissões e metadados. Se passar, teste também com duas contas comuns no aplicativo. A primeira deve conseguir salvar a própria bio. Ao entrar na segunda, a bio da primeira não deve aparecer. O SQL Editor com acesso administrativo não representa um usuário comum.

## Configurar o login

Em Authentication, abra o provedor Email e mantenha Confirm email ligado. Em URL Configuration, preencha Site URL com a URL HTTPS de uma página sua que confirme o cadastro e oriente a pessoa a voltar ao Orbit. Use uma página acessível aos amigos, sem localhost. O instalador não publica essa página. Salve e teste o link recebido por e-mail antes de distribuir o app.

## Recuperação e exclusão de conta

Em Authentication › Email Templates › Reset password, inclua o código com `{{ .Token }}` e peça para digitá-lo no Orbit. Para este fluxo, remova o link `{{ .ConfirmationURL }}` do modelo. Abrir esse link pode consumir o mesmo código. Configure o SMTP do projeto se a versão for distribuída a endereços externos à equipe.

~~~html
<h2>Recupere sua senha do Orbit</h2>
<p>Digite o código abaixo no Orbit para escolher uma nova senha.</p>
<p><strong>{{ .Token }}</strong></p>
<p>Se você não solicitou o código, ignore este e-mail.</p>
~~~

Aplique [0002_avatars.sql](../supabase/migrations/0002_avatars.sql) para configurar a coluna de avatar e o bucket. Publique a função `delete-account` no mesmo projeto. A função valida a sessão com o Auth, apaga as fotos daquele usuário e exclui a conta. A remoção do perfil acontece pela chave estrangeira. Use as credenciais administrativas apenas na Edge Function.

~~~shell
supabase functions deploy delete-account --project-ref <ref-do-projeto> --no-verify-jwt
~~~

Antes de distribuir, teste cadastro, confirmação por e-mail, login em outro PC, edição do perfil, recuperação e exclusão com uma conta criada só para essa conferência.
