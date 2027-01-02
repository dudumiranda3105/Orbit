<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Logo do Orbit" width="128">
</p>

<h1 align="center">Orbit</h1>
<p align="center">Sua biblioteca de jogos, sessões e conquistas em um só lugar.</p>
<p align="center">
  <a href="https://github.com/dudumiranda3105/Orbit/releases"><img alt="Releases" src="https://img.shields.io/github/v/release/dudumiranda3105/Orbit?label=Downloads&amp;color=6544BB"></a>
  <a href="https://discord.gg/3BJydgHnq9"><img alt="Discord" src="https://img.shields.io/badge/Discord-Orbit-5865F2?logo=discord&amp;logoColor=white"></a>
  <img alt="Windows" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-green">
</p>
<p align="center"><strong>Português (Brasil)</strong> · <a href="README.en.md" lang="en">English</a></p>

## O que é o Orbit?

Orbit é um launcher e rastreador de conquistas para Windows, com uma interface inspirada no espaço. Centralize jogos de diferentes origens, acompanhe sua evolução e personalize seu perfil sem precisar manter várias bibliotecas abertas. A biblioteca local funciona sem conta.

![Tela inicial do Orbit](docs/images/orbit-inicio.png)

<details>
<summary>Ver a biblioteca de jogos</summary>

![Biblioteca de jogos do Orbit](docs/images/orbit-biblioteca.png)

</details>

## Recursos

- **Biblioteca unificada:** Steam, Steam Families, Epic Games, GOG Galaxy, jogos de pastas locais, executáveis adicionados manualmente e histórico do RetroAchievements.
- **Identificação de jogos:** busca de metadados na Steam, associação manual e agrupamento de origens do mesmo jogo.
- **Tempo de jogo:** acompanhamento de sessões locais, histórico, atividade recente e importação de tempo disponível na Steam.
- **Conquistas:** progresso por jogo, diário de desbloqueios, retrospectiva por ano, jogos concluídos e próximos de completar.
- **Notificações:** avisos de novos desbloqueios com som, progresso e raridade quando disponíveis; leitura de arquivos locais de conquistas compatíveis, incluindo formatos Goldberg, CODEX e RUNE.
- **RetroAchievements:** conexão opcional para importar progresso, conquistas e atividade de jogos retrô. Não inclui emuladores nem ROMs.
- **Personalização:** capas, ícones, cores de destaque, favoritos, avatar e perfil com estatísticas e informações do setup.
- **Discord:** Rich Presence opcional para mostrar o jogo e o progresso da sessão.
- **OrbitGames:** pasta opcional para organizar e detectar jogos sem loja.

## Como experimentar

O Orbit está em prévia. Recursos e integrações podem mudar.

> **Aviso do Windows** — Os instaladores ainda não têm assinatura de editor (Authenticode). O [SmartScreen](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation) pode mostrar “O Windows protegeu o computador” ou indicar um editor desconhecido. Baixe somente da página oficial de Releases abaixo. Se não puder confirmar a origem do arquivo, cancele a instalação.

1. Consulte a página de [Releases](https://github.com/dudumiranda3105/Orbit/releases) para verificar os instaladores publicados.
2. Baixe o instalador NSIS (.exe) ou MSI (.msi) compatível com seu Windows.
3. Abra o Orbit e faça login, se disponível, ou escolha usar sem conta.
4. Na **Biblioteca**, adicione um jogo ou use **Configurações → Pastas** para detectar jogos locais.
5. Em **Configurações → Contas e lojas**, conecte as integrações desejadas.

### Integrações

| Origem | Funcionalidade | Configuração |
| --- | --- | --- |
| Steam | Biblioteca, identificação, tempo e conquistas | Conta Steam; chave Web API opcional para dados adicionais. |
| Steam Families | Jogos compartilhados e identificação de membros | Conexão opcional por QR code. |
| Epic Games / GOG Galaxy | Detecção de jogos instalados | Instalações locais das respectivas lojas. |
| Pastas locais | Detecção, execução e acompanhamento de jogos | Adicione pastas ou executáveis. |
| RetroAchievements | Histórico e conquistas retrô | Usuário e chave Web API. |
| SteamGridDB | Pesquisa de capas alternativas | Chave API opcional. |
| Discord | Rich Presence | Ative em Configurações → Discord. |

A disponibilidade de dados depende das permissões de perfil, das APIs externas e dos formatos suportados.

## Privacidade

- A biblioteca, as sessões e as conquistas são armazenadas localmente em SQLite.
- As chaves das integrações são guardadas no Gerenciador de Credenciais do Windows.
- Login e sincronização de perfil online são opcionais; quando configurados, usam Supabase para os dados do perfil.
- Discord vem desativado inicialmente. Ativá-lo com uma conta do Orbit pode tornar o avatar acessível por uma URL pública para a Rich Presence.
- A identificação de jogos pode enviar nomes de jogos ou pastas à busca da Steam. O registro local de erros pode conter nomes de jogos e caminhos; revise-o antes de compartilhar. O envio de erros por webhook é opcional.

## Desenvolvimento

**Stack:** Tauri 2, Rust, React 19, TypeScript, Vite, SQLite e Supabase (opcional).

### Requisitos

- Windows 10 ou 11, Node.js 22.12+ com npm.
- Rust com toolchain MSVC e Visual Studio Build Tools com a carga de trabalho Desktop com C++.
- Microsoft Edge WebView2 Runtime.

~~~powershell
git clone https://github.com/dudumiranda3105/Orbit.git
cd Orbit
npm ci
npm run tauri dev
~~~

### Estrutura do projeto

- [`src/`](src/) contém a interface React e os recursos usados pelo app.
- [`src-tauri/`](src-tauri/) contém o backend Rust, a configuração do Tauri e os ícones dos instaladores.
- [`supabase/`](supabase/) contém as migrações e funções do perfil online.
- [`docs/`](docs/) reúne os guias, as [imagens da documentação](docs/images/) e os [scripts de configuração do servidor Discord](docs/discord/LEIA-ME.md).

O Playwright CLI grava as capturas e os logs gerados em `docs/.playwright-cli/`. Essa pasta fica fora do Git.

### Testes e instaladores

| Tarefa | Comando |
| --- | --- |
| Testar a interface | `npm test` |
| Compilar a interface | `npm run build` |
| Testar o backend | `cargo test --manifest-path src-tauri/Cargo.toml --locked` |
| Gerar instaladores Windows | `npm run tauri build` |

Os instaladores são gerados em `src-tauri/target/release/bundle/nsis/` e `src-tauri/target/release/bundle/msi/`. A distribuição inclui a aplicação, não jogos, ROMs ou credenciais pessoais.

O GitHub Actions testa o app e gera instaladores de teste. O [guia de distribuição](docs/releases.md) explica como preparar uma release com a assinatura do atualizador do Orbit.

### Login e perfil online

Copie `.env.example` para `.env.local` e configure `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com a URL e a chave pública do seu projeto. Siga o [guia do Supabase](docs/supabase.md) para aplicar as migrações e preparar a autenticação. Nunca use chaves `service_role` ou secret em variáveis `VITE_` destinadas ao consumidor.

## Comunidade

Entre no [servidor oficial do Orbit no Discord](https://discord.gg/3BJydgHnq9) para acompanhar novidades, tirar dúvidas, enviar sugestões e compartilhar feedback.

## Contribuir

[Relate um problema ou sugira uma melhoria](https://github.com/dudumiranda3105/Orbit/issues/new/choose). Para erros, informe as versões do Orbit e do Windows e os passos para reproduzir o problema. Remova dados pessoais de capturas e logs.

Distribuído sob a [licença MIT](LICENSE). Orbit é um projeto independente, sem afiliação às plataformas integradas.
