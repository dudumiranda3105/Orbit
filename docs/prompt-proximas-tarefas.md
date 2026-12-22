# Orbit: próximas tarefas (prompt para outra IA)

Cole tudo abaixo da linha no Antigravity, no ChatGPT/Codex ou em outra IA de código.

---

Você vai continuar o desenvolvimento do **Orbit**, um launcher de jogos pessoal para Windows. Ele é feito com Tauri 2 (Rust no backend, React + TypeScript + Vite no frontend) e usa SQLite.

## Onde está o projeto

- Pasta: `C:\Users\Dudu\Documents\Tools\orbit`
- Trabalhe na branch **`dev`**. Não use a `main` nem a `orbit-v1`.
- Antes de começar, leia:
  - `docs/superpowers/specs/2026-12-18-orbit-design.md` (o design aprovado)
  - `docs/notas-de-design.md` (decisões visuais aprovadas pelo usuário)
  - `.superpowers/sdd/2026-12-18-orbit-v1/progress.md` (histórico, decisões e pendências)
  - `.superpowers/sdd/2026-12-18-orbit-v1/final-review.md` (revisão geral do código, com os achados numerados)

## Regras que valem para todas as tarefas

1. **Testes antes do código.** Para cada mudança de comportamento:
   - escreva primeiro o teste e veja ele falhar;
   - depois escreva o código;
   - por fim, veja o teste passar.
2. **Comandos de verificação.** Rust (no bash):
   - `export PATH="/c/Users/Dudu/.cargo/bin:$PATH"`
   - `cargo test --manifest-path src-tauri/Cargo.toml`

   Frontend: `npx vitest run` e `npx tsc --noEmit`.
3. **Ao terminar cada tarefa**, rode tudo. Tudo precisa passar e o Rust não pode ter nenhum warning. Hoje passam 168 testes no Rust e 52 na interface.
4. **Um commit por tarefa**, com mensagem em português, na branch `dev`.
5. **Texto da interface:**
   - em português do Brasil, simples;
   - **nunca** usar travessão (—);
   - nunca usar rótulo em CAIXA ALTA espaçada.
6. **Visual:** siga o que já existe em `src/styles/orbit.css`, com os tokens de `tokens.css`:
   - tema escuro "cinema" e tema claro;
   - Space Grotesk em títulos, números, menu e botões;
   - Onest nos textos;
   - a cor de destaque vem de uma variável CSS escolhida nas Configurações, nunca deixe o roxo fixo no código.

   Não use a skill `orbit-design`: ela está quase vazia e contradiz o design aprovado.
7. **Segurança:**
   - A chave da Steam fica só no Gerenciador de Credenciais do Windows (crate `keyring`, serviço `orbit`). Ela nunca vai pro frontend, pro SQLite nem pro log.
   - Nada de injeção de DLL nem de leitura da memória de outros processos.
   - O banco do GOG Galaxy só pode ser aberto em modo leitura.
   - Não copie código do Lymalink (é GPL-3.0, serve só de referência).
8. **Rede:** só pode acessar os endereços abaixo. Se precisar de outro, pare e pergunte.
   - `api.steampowered.com`
   - `steamcommunity.com`
   - as CDNs da Steam (`*.steamstatic.com`, `steamcdn-a.akamaihd.net`)
   - SteamGridDB (`www.steamgriddb.com/api/v2`, `cdn2.steamgriddb.com`)
   - o projeto Supabase do usuário (`*.supabase.co`)
9. **Banco de dados:** o banco do usuário já existe no PC dele. Toda mudança de schema entra como migração nova em `src-tauri/src/db/mod.rs`:
   - suba o `user_version`;
   - rode dentro de uma transação;
   - garanta que pode rodar de novo sem quebrar;
   - escreva um teste.
10. **Subagentes:** se você usar subagentes, use modelos leves nas tarefas simples e um intermediário nas que juntam várias partes ou revisam código.
11. **Revisão:** ao fim de cada tarefa, revise o próprio diff procurando bugs antes do commit.

## Tarefas

Faça na ordem. Cada uma é independente e termina com um commit.

### Tarefa 1: ícones de conquista que estão na pasta do jogo do emulador

**Problema:**
- Os ícones de conquista de emulador (Goldberg, CODEX, RUNE) ficam dentro da pasta do jogo, como mostra `src-tauri/src/emu/mod.rs`, perto da linha 134.
- O Tauri só deixa a interface carregar imagens de `$APPDATA/images/**` (`assetProtocol.scope` em `src-tauri/tauri.conf.json`).
- Por isso, esses ícones não aparecem no aviso nem nas listas. No lugar deles aparece um troféu.

**O que fazer:**
- Quando o Orbit ler as conquistas do emulador, copie o ícone para `$APPDATA/images/emu/<appid>/<nome-do-arquivo>`.
  - Só copie se ainda não existir ou se tiver mudado.
  - Grave esse caminho no banco, no lugar do caminho original.
- Não amplie o `assetProtocol.scope` para fora de `$APPDATA`.

**Pronto quando:**
- Um teste com uma pasta de emulador falsa, que tenha um ícone, mostra o arquivo copiado e o caminho novo gravado.
- Ícone ausente continua caindo no troféu, sem erro.

### Tarefa 2: nome certo para jogo que só existe no emulador

**Problema:** um jogo que só aparece numa pasta de conquistas de emulador vira "Jogo 1451810" na biblioteca, e as conquistas aparecem com o nome técnico (ex.: `ACH_WIN_01`). O código está em `src-tauri/src/watcher.rs`, perto das linhas 73 a 81.

**O que fazer, nesta ordem de tentativa:**
1. Se existir `steam_settings/achievements.json` (formato do Goldberg) perto do save, use dele o nome e a descrição de cada conquista.
2. Se o usuário tiver chave da Steam, use `ISteamUserStats/GetSchemaForGame` para buscar o nome do jogo e das conquistas.
3. Sem chave, tente o XML público da comunidade Steam.

Não sobrescreva um nome que o usuário editou à mão.

**Pronto quando:** existe um teste para cada fonte (com fixture) e um teste provando que o nome editado pelo usuário é mantido.

### Tarefa 3: desvincular a conta Steam

**Problema:** a conta Steam principal fica travada para sempre. O `merge_settings_patch` em `src-tauri/src/commands.rs` recusa a troca, e não existe botão para desfazer. Um clique errado só se resolve editando o banco à mão.

**O que fazer:**
- Crie o comando `unlink_steam_account`. Ele:
  - destrava;
  - limpa o `steam_id`;
  - mantém os jogos e conquistas já gravados.
- Nas Configurações, em "Contas e lojas", adicione o botão **"Desvincular conta"**:
  - com uma confirmação simples ("Os jogos e conquistas já salvos continuam aqui");
  - depois disso, o seletor de conta Steam volta a aparecer.

**Pronto quando:** existe um teste do comando no Rust e um teste da tela no Vitest.

### Tarefa 4: preparar o Supabase para amigos testarem

**Problema:** o login, o cadastro e o perfil na nuvem usam a tabela `profiles` do Supabase, mas o schema e as regras de segurança (RLS) dessa tabela não estão no repositório. O código está em `src/lib/supabase.ts`, perto das linhas 449 e 482. A chave pública do Supabase vai junto no instalador, então a segurança depende 100% do RLS.

**O que fazer:**
- Crie `supabase/migrations/0001_profiles.sql` com:
  - a tabela `profiles`: `id uuid primary key references auth.users on delete cascade`, `username text unique`, `bio text`, `updated_at timestamptz`;
  - `alter table profiles enable row level security`;
  - políticas em que cada usuário **só lê e só altera a própria linha** (`auth.uid() = id`);
  - nada de política para `anon`.
- Escreva `docs/supabase.md`:
  - como aplicar essa migração no painel do Supabase (SQL Editor);
  - como conferir que o RLS está ligado;
  - quais configurações de Auth deixar: confirmação de e-mail ligada e "Site URL".
- **Não** rode nada no projeto Supabase do usuário. Só escreva os arquivos. Quem aplica é ele.

**Pronto quando:** o SQL roda sem erro num Postgres local ou é revisado linha por linha, e o `docs/supabase.md` explica tudo em português simples.

### Tarefa 5: esconder o botão "Testar configuração inicial" no instalador

**Problema:** nas Configurações, o botão "Testar configuração inicial" (`src/screens/Settings.tsx`, perto da linha 470) é uma ferramenta de teste e aparece para quem instala.

**O que fazer:** mostre o botão só em desenvolvimento (`import.meta.env.DEV`).

**Pronto quando:** existe um teste confirmando que o botão não aparece fora do modo de desenvolvimento.

### Tarefa 6: pequenos acertos pendentes

Cada item tem a origem entre parênteses. Os arquivos de revisão citados estão em `.superpowers/sdd/2026-12-18-orbit-v1/`.

- **Caminho da pasta** (`src/screens/GameDetail.tsx`, linhas 63 a 67, `shortPath`): ele sempre junta as partes com `\`. Detecte o separador do caminho original e preserve o `\\` do começo de caminhos de rede.
- **Coluna das conquistas em tela estreita** (`src/styles/orbit.css`, perto da linha 2345): use `minmax(0,1fr)` também no breakpoint estreito da `.ar`.
- **Aviso de conquista** (`watcher.rs`, função `deliver`): um erro de banco em `achievements::for_game` não pode parar o lote inteiro.
- **Interface sem atualizar** (`lib.rs`, função `unlocked`): se ler as preferências falhar, use as preferências padrão em vez de ficar em silêncio, e emita os eventos `library-changed` e `unlock` mesmo assim.
- **Fila de avisos** (`toast.rs`, função `show`):
  - limite a fila de cartões, por exemplo a 10, e junte o resto num aviso agrupado;
  - quando só o som estiver ligado, não reserve os 6 s do cartão.
- **Pasta recém-adicionada** (`lib.rs`, segundo plano): leia `watch_paths` depois de pegar o lock, para não perder uma pasta adicionada naquele instante.
- **Mensagem do login** (`src/lib/supabase.ts`, perto das linhas 404 e 418): sessão salva sem `refreshToken` deve mostrar "sessão venceu", não "servidor fora do ar".
- **Sincronização Steam com chave** (`sync.rs`): falta teste para a parada no 429, na chave recusada e no perfil privado (achado N-1 de `review-fix-b-r1.md`).
- **Tempo de jogo** (`sync.rs`, perto da linha 224, `keep_playtime`): não use `.ok()` que trata qualquer erro de SQL como "sem valor". Propague o erro.
- **Executável escolhido** (`commands.rs`, `update_game_inner`): valide o `exePath` **antes** de salvar a atualização do jogo.

**Pronto quando:** cada item tiver o seu teste e tudo passar.

## Ao terminar

- Rode toda a verificação (Rust, Vitest e tsc) e gere o instalador com `npm run tauri build`.
  - Os instaladores saem em `src-tauri/target/release/bundle/`.
  - Se o Orbit em modo de teste estiver aberto, não precisa fechar: o build gera os arquivos em `release`, uma pasta separada.
- Acrescente no fim de `.superpowers/sdd/2026-12-18-orbit-v1/progress.md` uma linha por tarefa: o que foi feito, o commit e os testes.
- Responda em português simples, com: o que mudou, o que não deu para fazer e por quê, e o resultado dos testes.
