# Checklist de validação do Orbit v1

Este documento registra a validação de runtime da Etapa 23 do Orbit v1 neste PC (Windows 10/11). Ele está dividido entre o que já foi comprovado automaticamente no ambiente local e o roteiro de verificação manual que depende de credenciais pessoais (chave da Steam Web API, conta YGP), interação com diálogos nativos ou jogo aberto em tela cheia sem borda.

---

## 1. Verificado automaticamente neste PC

### 1.1 Detecção de lojas locais e resiliência quando ausentes
- **Steam local detectada:** instalação encontrada em `C:\Program Files (x86)\Steam`, com `config\libraryfolders.vdf` válido e **8 manifestos** `appmanifest_*.acf` lidos com sucesso:
  - `526870` (Satisfactory)
  - `418370` (Resident Evil 7 Biohazard)
  - `431960` (Wallpaper Engine)
  - `480`
  - `228980`
  - `1905180`
  - `4162040`
  - `5228920`
- **Epic Games Launcher ausente neste PC:** pasta `C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests` inexistente. O backend captura a ausência sem erro fatal e expõe o status `Não encontrado neste PC` na tela de Configurações.
- **GOG Galaxy ausente neste PC:** banco `C:\ProgramData\GOG.com\Galaxy\storage\galaxy-2.0.db` inexistente. O backend trata a ausência sem travar e expõe o status `Não encontrado neste PC` na tela de Configurações.

### 1.2 Leitura de arquivo real de emulador neste PC
- **Arquivo RUNE real encontrado:** `C:\Users\Public\Documents\Steam\RUNE\1451810\achievements.ini` (conteúdo `[SteamAchievements]` com `Count=0`).
- **Comportamento validado:** os leitores de emulador (`Goldberg`, `CODEX` e `RUNE`) processam pastas reais e fixtures sem falhar diante de `Count=0`, arquivos parciais durante salvamento ou primeira varredura de pasta já populada (que grava o estado inicial sem disparar avisos retroativos).

### 1.3 Gerenciador de Credenciais do Windows
- **Comando executado:** `cargo test --offline -- --ignored secrets_roundtrip`
- **Resultado:** passou em `0,03s`. Gravou, leu e removeu uma credencial real no Gerenciador de Credenciais do Windows sob o serviço `orbit` (crate `keyring`), confirmando que chaves da Steam Web API e do SteamGridDB não vão para o SQLite nem para logs.

### 1.4 Suíte de backend Rust e teste de fumaça nativo
- **Testes automatizados Rust:** `122` testes unitários e de integração passando (`1` ignorado por padrão — `secrets_roundtrip`, validado na seção 1.3), `0` falhas e `0` warnings no crate `orbit` via `cargo test --manifest-path src-tauri/Cargo.toml --offline`, cobrindo:
  - Banco SQLite, migrações e agregações de perfil, estatísticas, sessões recentes (`recent_sessions`) e horas jogadas (`db::games::minutes`).
  - Scanner de pastas locais (nomes com acentos, espaços e símbolos, escolha do maior `.exe` válido).
  - Leitores `Goldberg`, `CODEX` e `RUNE` + observador (`watcher`) com debounce e proteção contra avisos duplicados.
  - Rastreador de processos e sessões, incluindo transição de `launcher.exe` para `game.exe` na mesma pasta como sessão única.
  - Cliente da Steam Web API simulado (diferenciação entre perfil privado HTTP 403 e chave recusada, tratamento de `unlocktime = 0`) e cliente do SteamGridDB.
- **Teste de fumaça nativo do runtime Tauri (Etapas 14 e 15):** executado com banco em memória e `autostart` desligado, comprovando:
  - Início oculto com argumento `--hidden` (janela principal não abre na tela, processo permanece na bandeja).
  - Prevenção de múltiplas instâncias (`single-instance`): abrir uma segunda instância foca e exibe a janela da instância já ativa.
  - Fechar a janela principal oculta o aplicativo na bandeja do sistema em vez de encerrar o monitoramento.
  - Exibição de 2 avisos de conquista (`toast`) sem roubar o foco da janela em primeiro plano e ocultação automática após `6s`.

### 1.5 Suíte de frontend, compilação e inspeção visual das telas
- **Testes unitários de interface:** **12 suítes Vitest (23 testes)** passando (`npm test`).
- **Compilação limpa:** `tsc && vite build` sem erros de tipos ou bundle; compilação Cargo/Tauri com `custom-protocol` concluída com sucesso.
- **Validação visual automatizada (Playwright):** todas as telas e estados foram inspecionados nos temas escuro e claro:
  - **Home:** banner do último jogo, prateleira Continuar, cartão de perfil com mapa de atividade de 20 semanas e conquistas recentes.
  - **Biblioteca:** abas por origem, filtro `Só instalados`, ordenação, busca rápida (`Ctrl+K`) e modal `Adicionar jogo`.
  - **Detalhes do jogo:** temas escuro e claro, menu de ações (favorito, finalizado, nota, editar executável/capa, ocultar), abas de conquistas e estado informativo de jogos da Epic (`Conquistas da Epic ainda não são lidas`).
  - **Conquistas:** linha do tempo agrupada por dia, filtro por origem e resumo lateral nos temas escuro e claro.
  - **Perfil:** abas `Perfil`, `Estatísticas` e `Atividade`, modal `Editar perfil`, temas escuro e claro.
  - **Configurações:** temas escuro e claro, troca das 6 cores de destaque ao vivo (`--accent`), seções `Contas e lojas`, `Pastas`, `Notificações` e `Sobre`.
  - **Janela de aviso (`toast.html`):** validada na resolução exata de `380x96`.

### 1.6 Build de produção e instaladores Windows
- **Comando executado:** `npm run tauri build` (com ambiente MSVC `vcvars64.bat`, alvos `nsis` e `msi` configurados em `src-tauri/tauri.conf.json`).
- **Resultado:** concluído com código `0`, `tsc && vite build` sem erros e compilação Rust `release` (LTO) com `0` warnings no crate `orbit`.
- **Artefatos gerados:**
  - Executável release: `src-tauri\target\release\orbit.exe` (`12,41 MB` / `13.016.064 bytes`)
  - Instalador NSIS (`.exe`): `src-tauri\target\release\bundle\nsis\Orbit_0.1.0_x64-setup.exe` (`5,06 MB` / `5.307.758 bytes`)
  - Instalador MSI (`.msi`): `src-tauri\target\release\bundle\msi\Orbit_0.1.0_x64_en-US.msi` (`6,52 MB` / `6.836.224 bytes`)

---

## 2. Checklist de verificação manual pelo usuário

Execute os itens abaixo com o aplicativo compilado (`npm run tauri dev` ou instalador gerado por `npm run tauri build`) usando seus dados reais.

### 2.1 Conta Steam real e contagem de jogos
- [ ] Em **Configurações > Contas e lojas**, preencher a chave da **Steam Web API** e o identificador do perfil Steam (SteamID64, link do perfil ou vanity URL) e salvar.
- [ ] Confirmar que o campo da chave fica oculto após salvar e que o status muda para `Conectado como <seu nome>, <N> jogos` após o término da barra de sincronização.
- [ ] Ir em **Biblioteca > aba Steam** (com o filtro `Só instalados` desligado) e confirmar que o número total de jogos bate exatamente com o total de jogos da sua conta Steam.
- [ ] Ligar o filtro `Só instalados` e verificar se permanecem os jogos instalados localmente em `C:\Program Files (x86)\Steam`.

### 2.2 Total de conquistas comparado ao YGP
- [ ] Após a sincronização completa da Steam e a leitura das suas pastas locais de conquistas, abrir **Perfil** (ou **Conquistas**) e anotar o número total de conquistas exibido pelo Orbit.
- [ ] Comparar esse total com o total exibido no seu perfil do **YGP (Your Game Profile)**.
- [ ] Confirmar que eventual diferença corresponde apenas às origens esperadas fora do escopo da Steam + emuladores configurados na v1 (jogos de consoles, RetroAchievements, jogos da Epic Games sem emulador local ou pastas de conquistas de emulador ainda não adicionadas).

### 2.3 Pastas reais, seletores nativos e conquistas de emulador
- [ ] Em **Configurações > Pastas**, clicar em `Adicionar pasta` em **Pastas de jogos** e em **Pastas de conquistas**, validando a abertura e seleção no diálogo nativo de pastas do Windows (incluindo caminhos com espaços ou acentos, se houver).
- [ ] Adicionar suas pastas reais de conquistas de emulador (por exemplo: `C:\Users\Public\Documents\Steam\RUNE`, `%APPDATA%\Goldberg SteamEmu Saves`, `%PUBLIC%\Documents\Steam\CODEX` ou a pasta onde ficam os saves do seu Call of Duty 4 / outros jogos).
- [ ] Confirmar que, na **primeira leitura** de uma pasta que já tinha conquistas desbloqueadas, as conquistas aparecem na tela do jogo e na linha do tempo **sem disparar uma sequência de avisos na tela**.
- [ ] Na **Biblioteca**, clicar em `Adicionar jogo`, selecionar um `.exe` real pelo seletor nativo (e opcionalmente uma capa local ou via chave do SteamGridDB) e confirmar que o jogo entra na aba `Sem loja`.

### 2.4 Aviso de conquista sobre jogo em tela cheia sem borda, som e Windows
- [ ] Em **Configurações > Notificações**, ativar o aviso no jogo, a notificação do Windows e o som; clicar em `Testar aviso` testando as 3 posições (`Em cima à direita`, `Embaixo à direita`, `Embaixo à esquerda`).
- [ ] Abrir um jogo configurado em **tela cheia sem borda** (`borderless fullscreen`).
- [ ] Desbloquear uma conquista real em um jogo de emulador monitorado (ou provocar um novo desbloqueio real enquanto o jogo está em foco) e verificar:
  - O cartão `380x96` aparece **por cima do jogo** na posição escolhida.
  - O jogo **não perde o foco** do teclado/mouse e não minimiza.
  - O cartão desaparece sozinho após cerca de 6 segundos.
  - O som de conquista toca (quando habilitado).
  - A notificação também fica registrada na **Central de Notificações do Windows** (quando habilitada).

### 2.5 Lançamento de jogos e sessão real no mapa de atividade
- [ ] Abrir a tela de **Detalhes do jogo** de um título instalado (Steam ou `.exe` local) e clicar em `Jogar`, confirmando que o jogo inicia corretamente.
- [ ] Com o jogo aberto, verificar no **Perfil** a indicação de `Jogando agora`. Se tiver um jogo que abre primeiro um `launcher.exe` e depois troca para o executável principal na mesma pasta, confirmar que a sessão permanece contínua.
- [ ] Jogar por alguns minutos e fechar o jogo.
- [ ] Confirmar que:
  - O tempo jogado foi somado ao contador de horas do jogo.
  - A sessão encerrada aparece em **Perfil > aba Atividade**.
  - As horas da sessão aparecem no **dia correto** nos mapas de atividade (Home de 20 semanas, Perfil de 90 dias e Estatísticas do ano).

### 2.6 Bandeja do sistema e comando `Sair`
- [ ] Clicar no botão fechar (`X`) da janela do Orbit e confirmar que a janela some da barra de tarefas, mas o ícone do Orbit continua ativo na bandeja do sistema (perto do relógio).
- [ ] Clicar no ícone do Orbit na bandeja (ou tentar abrir o executável uma segunda vez) e confirmar que a janela principal volta para a frente.
- [ ] Abrir o menu de contexto (botão direito) no ícone da bandeja e clicar em `Sair`.
- [ ] Abrir o Gerenciador de Tarefas (ou rodar `Get-Process orbit -ErrorAction SilentlyContinue` no PowerShell) e confirmar que o processo foi encerrado por completo.

### 2.7 Inicialização com o Windows (`autostart` com `--hidden`)
- [ ] Em **Configurações > Aparência**, ativar a opção `Abrir junto com o Windows`.
- [ ] No PowerShell, consultar a chave de inicialização do usuário:
  ```powershell
  Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
  ```
- [ ] Confirmar que existe a entrada do Orbit apontando para o executável do app com o argumento `--hidden`.
- [ ] Desativar `Abrir junto com o Windows` e rodar o comando novamente para confirmar que a entrada foi removida do Registro (deixar ativado ao final caso deseje usar no dia a dia).

### 2.8 GOG Galaxy e Epic Games Launcher (opcional, se instalados no futuro)
- [ ] Caso instale o **GOG Galaxy** neste PC (`C:\ProgramData\GOG.com\Galaxy\storage\galaxy-2.0.db`), abrir **Configurações > Contas e lojas** e confirmar que o status passa a exibir `Encontrado, <N> jogos` e que os jogos e conquistas locais do GOG aparecem na Biblioteca.
- [ ] Caso instale o **Epic Games Launcher** neste PC (`C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests`), confirmar que o status passa a exibir `Encontrado, <N> jogos`, que os títulos entram na aba `Epic` com rastreamento de horas e que a tela do jogo mostra `Conquistas da Epic ainda não são lidas`.

### 2.9 Pacote instalador de produção
- [x] Gerar o instalador de produção com `npm run tauri build` e verificar os artefatos criados em `src-tauri\target\release\bundle\` (`nsis\Orbit_0.1.0_x64-setup.exe`, `5,06 MB`, e `msi\Orbit_0.1.0_x64_en-US.msi`, `6,52 MB`).
- [ ] Instalar e abrir a versão empacotada, confirmando que o banco SQLite local é criado na pasta de dados do aplicativo sem conflito com o ambiente de desenvolvimento.

---

## 3. Registro da validação com dados reais

Preencha após concluir a etapa manual:

| Item conferido | Valor esperado / referência | Valor observado no Orbit | Status / Observações |
| :--- | :--- | :--- | :--- |
| Data da verificação | - | | |
| Jogos na conta Steam | Total no perfil Steam: `___` | Aba Steam no Orbit: `___` | |
| Total de conquistas | Total no YGP: `___` | Total no Orbit: `___` | Diferença explicada por: |
| Jogo(s) de emulador testado(s) | Formato (Goldberg / CODEX / RUNE) | Conquistas lidas: `___` | |
| Aviso sobre tela cheia sem borda | Visível `380x96`, sem roubar foco, com som | | |
| Sessão no mapa de atividade | Minutos gravados no dia local correto | | |
| Registro `Run` (`--hidden`) e `Sair` | Chave criada/removida e processo encerrado | | |
