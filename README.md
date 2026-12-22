<div align="center">
  <img src="src-tauri/icons/128x128.png" alt="" width="96" height="96">
  <h1>Orbit</h1>
  <p><strong>Seus jogos, suas horas e suas conquistas em um só lugar.</strong></p>
  <p>Launcher e rastreador de conquistas para Windows.</p>
  <p>
    <a href="#como-experimentar"><strong>Como experimentar</strong></a> ·
    <a href="#recursos">Recursos</a> ·
    <a href="#desenvolvimento">Desenvolvimento</a> ·
    <a href="https://github.com/dudumiranda3105/Orbit/issues">Issues</a>
  </p>
  <img src="docs/images/orbit-inicio.png" alt="Tela inicial do Orbit com Satisfactory em destaque, progresso de conquistas e jogos recentes">
  <p><sub>Tela inicial do Orbit com uma biblioteca de demonstração.</sub></p>
</div>

## Como experimentar

Use o Orbit no **Windows 10 ou 11**. A biblioteca funciona localmente e pode ser usada sem uma conta.

A página de [Releases](https://github.com/dudumiranda3105/Orbit/releases) reúne as versões publicadas quando disponíveis. Para testar direto do código-fonte ou gerar seu próprio instalador, siga as instruções de [desenvolvimento](#desenvolvimento).

## Recursos

| | |
| --- | --- |
| **Biblioteca unificada** | Encontre jogos instalados da Steam, Epic Games e GOG Galaxy. Adicione executáveis ou pastas e abra os jogos pelo Orbit. |
| **Histórico de jogo** | Consulte o tempo jogado, as sessões recentes e o progresso de cada jogo. |
| **Conquistas** | Receba avisos de desbloqueio e importe dados pela Steam Web API. O Orbit também lê arquivos locais nos formatos Goldberg, CODEX e RUNE. |
| **Capas personalizadas** | Escolha uma imagem local ou busque artes pela integração opcional com o SteamGridDB. |

![Biblioteca do Orbit em modo grade, com filtros por origem e progresso](docs/images/orbit-biblioteca.png)

## Desenvolvimento

O Orbit usa **Tauri 2**, **Rust**, **React** e **TypeScript**, com armazenamento local em **SQLite**.

### Pré-requisitos

- Node.js 22.12 ou superior, com npm.
- Rust e Cargo com a toolchain MSVC.
- Visual Studio Build Tools com a carga de trabalho **Desenvolvimento para desktop com C++** e o Microsoft Edge WebView2 Runtime.

### Iniciar o aplicativo

```powershell
git clone https://github.com/dudumiranda3105/Orbit.git
cd Orbit
npm ci
npm run tauri dev
```

> [!TIP]
> Na primeira execução, use **Configurações → Pastas** para adicionar diretórios de jogos ou conquistas. Configure as integrações em **Contas e lojas** ou adicione um executável diretamente pela **Biblioteca**.

### Login e perfil online

O Supabase é opcional para usar a biblioteca local. Para habilitar cadastro, login e sincronização de perfil, copie `.env.example` para `.env.local` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com os valores do seu projeto. Use a chave publicável do projeto. As etapas de migração e configuração de e-mail estão no [guia do Supabase](docs/supabase.md).

### Testes e instaladores

| Tarefa | Comando |
| --- | --- |
| Testar a interface | `npm test` |
| Testar o backend Rust | `cargo test --manifest-path src-tauri/Cargo.toml` |
| Gerar os instaladores do Windows | `npm run tauri build` |

O build gera instaladores NSIS (`.exe`) e MSI (`.msi`) em `src-tauri/target/release/bundle/`. O [checklist de validação](docs/checklist-v1.md) reúne os cenários de teste do aplicativo no Windows.

## Contribuir

Para relatar um problema ou sugerir uma melhoria, abra uma [issue no GitHub](https://github.com/dudumiranda3105/Orbit/issues). Se for um erro, inclua a versão do Orbit, a versão do Windows e os passos para reproduzi-lo.

## Licença

[MIT](LICENSE).
