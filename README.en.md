<p align="center">
  <img src="docs/images/orbit-capa.png" alt="Orbit — game library and achievement tracker for Windows. The home screen shows Satisfactory and its achievement progress." width="1440">
</p>

<p align="center">
  <a href="#getting-started"><img src="https://img.shields.io/badge/Try%20it%20on%20Windows-6544BB?style=for-the-badge" alt="Try it on Windows"></a>
</p>

<p align="center">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-25252B?logo=rust&amp;logoColor=white">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri%202-25252B?logo=tauri&amp;logoColor=FFC131">
  <img alt="React" src="https://img.shields.io/badge/React-25252B?logo=react&amp;logoColor=61DAFB">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-25252B?logo=typescript&amp;logoColor=79B8FF">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-25252B?logo=sqlite&amp;logoColor=8CD4FF">
</p>

<p align="center"><a href="README.md" lang="pt-BR">Português (Brasil)</a> · <strong>English</strong></p>

## What Orbit does

Bring together games from **Steam, Epic Games, GOG Galaxy, and local folders**. Launch them from Orbit and see what you played, how long you played, and which achievements you unlocked.

- **Unified library** — detect installed games, add executables, and organize your collection with filters and custom covers.
- **Play history** — track hours played, review recent sessions, and see your progress in each game.
- **Achievements** — get unlock notifications, import data through the Steam Web API, and read local files in Goldberg, CODEX, and RUNE formats.

<details>
<summary>See Orbit in action</summary>

### Home

![Orbit home screen featuring Satisfactory and recently played games](docs/images/orbit-inicio.png)

### Library

![Orbit library grid with source filters and achievement progress](docs/images/orbit-biblioteca.png)

The screenshots show the Portuguese interface with demo data.

</details>

## Getting started

Orbit runs on **Windows 10 and 11**. You can use the local library without an account.

Check [Releases](https://github.com/dudumiranda3105/Orbit/releases) for installers when they are available. You can also run Orbit from source or [build an installer](#tests-and-installers).

On your first launch, open **Biblioteca** (Library) to add a game, or open **Configurações → Pastas** (Settings → Folders) to add game and achievement directories. Integrations are under **Configurações → Contas e lojas** (Settings → Accounts and stores).

## Development

Orbit uses Tauri 2 and Rust for the desktop application, React and TypeScript for the interface, and SQLite for local storage.

### Run from source

Install Node.js 22.12 or later with npm, Rust with the MSVC toolchain, Visual Studio Build Tools with the **Desktop development with C++** workload, and Microsoft Edge WebView2 Runtime.

```powershell
git clone https://github.com/dudumiranda3105/Orbit.git
cd Orbit
npm ci
npm run tauri dev
```

### Tests and installers

| Task | Command |
| --- | --- |
| Run frontend tests | `npm test` |
| Run Rust backend tests | `cargo test --manifest-path src-tauri/Cargo.toml` |
| Build Windows installers | `npm run tauri build` |

The NSIS (`.exe`) and MSI (`.msi`) installers are written to `src-tauri/target/release/bundle/`.

### Sign-in and online profiles

To enable registration, sign-in, and profile synchronization, copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` with your project values. The [Supabase setup guide](docs/supabase.md) covers the migration and email confirmation setup in Portuguese.

## Contributing

Open a [GitHub issue](https://github.com/dudumiranda3105/Orbit/issues) to report a problem or suggest an improvement. For bugs, include your Orbit and Windows versions and the steps to reproduce the issue.

Released under the [MIT license](LICENSE).
