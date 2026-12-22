<p align="center">
  <img src="docs/images/orbit-capa.png" alt="Orbit — biblioteca de jogos e conquistas para Windows. A tela inicial mostra Satisfactory e o progresso de conquistas." width="1440">
</p>

<p align="center"><a href="#como-experimentar"><img src="docs/images/orbit-experimentar.png" alt="Experimentar no Windows" width="278" height="46"></a></p>

<p align="center">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-25252B?logo=rust&amp;logoColor=white">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri%202-25252B?logo=tauri&amp;logoColor=FFC131">
  <img alt="React" src="https://img.shields.io/badge/React-25252B?logo=react&amp;logoColor=61DAFB">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-25252B?logo=typescript&amp;logoColor=79B8FF">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-25252B?logo=sqlite&amp;logoColor=8CD4FF">
</p>

<p align="center"><strong>Português (Brasil)</strong> · <a href="README.en.md" lang="en">English</a></p>

## O que o Orbit faz

Reúna jogos da **Steam, Epic Games, GOG Galaxy e pastas locais**. Abra seus jogos pelo Orbit e acompanhe o que jogou, por quanto tempo e quais conquistas desbloqueou.

- **Biblioteca unificada** — detecte instalações, adicione executáveis e organize sua coleção com filtros e capas personalizadas.
- **Histórico de jogo** — acompanhe suas horas, consulte sessões recentes e veja o progresso por jogo.
- **Conquistas** — receba avisos de desbloqueio, importe dados pela Steam Web API e leia arquivos nos formatos Goldberg, CODEX e RUNE.

<details>
<summary>Ver a interface do Orbit</summary>

### Tela inicial

![Tela inicial do Orbit com Satisfactory em destaque e jogos recentes](docs/images/orbit-inicio.png)

### Biblioteca

![Biblioteca do Orbit em grade, com filtros por origem e progresso](docs/images/orbit-biblioteca.png)

As capturas mostram a interface do Orbit com dados de demonstração.

</details>

## Como experimentar

O Orbit roda no **Windows 10 ou 11**. A biblioteca local funciona sem conta.

Consulte [Releases](https://github.com/dudumiranda3105/Orbit/releases) para encontrar instaladores quando forem publicados. Você também pode executar o projeto pelo código-fonte ou [gerar seu próprio instalador](#testes-e-instaladores).

Na primeira execução, abra a **Biblioteca** para adicionar um jogo ou vá a **Configurações → Pastas** para incluir diretórios de jogos e conquistas. As integrações ficam em **Configurações → Contas e lojas**.

## Desenvolvimento

O aplicativo usa Tauri 2 e Rust no desktop, React e TypeScript na interface e SQLite para armazenamento local.

### Executar pelo código-fonte

Instale o Node.js 22.12 ou superior com npm, Rust com a toolchain MSVC, o Visual Studio Build Tools com **Desenvolvimento para desktop com C++** e o Microsoft Edge WebView2 Runtime.

```powershell
git clone https://github.com/dudumiranda3105/Orbit.git
cd Orbit
npm ci
npm run tauri dev
```

### Testes e instaladores

| Tarefa | Comando |
| --- | --- |
| Testar a interface | `npm test` |
| Testar o backend Rust | `cargo test --manifest-path src-tauri/Cargo.toml` |
| Gerar instaladores para Windows | `npm run tauri build` |

Os instaladores NSIS (`.exe`) e MSI (`.msi`) são gerados em `src-tauri/target/release/bundle/`.

### Login e perfil online

Para habilitar cadastro, login e sincronização de perfil, copie `.env.example` para `.env.local` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com os valores do seu projeto. Siga o [guia do Supabase](docs/supabase.md) para aplicar a migração e configurar a confirmação por e-mail.

## Contribuir

Abra uma [issue](https://github.com/dudumiranda3105/Orbit/issues) para sugerir uma melhoria ou relatar um problema. Se for um erro, inclua as versões do Orbit e do Windows e os passos para reproduzi-lo.

Distribuído sob a [licença MIT](LICENSE).
