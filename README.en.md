<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Orbit logo" width="128">
</p>

<h1 align="center">Orbit</h1>
<p align="center">Your game library, play sessions, and achievements in one place.</p>
<p align="center">
  <a href="https://github.com/dudumiranda3105/Orbit/releases"><img alt="Releases" src="https://img.shields.io/github/v/release/dudumiranda3105/Orbit?label=Downloads&amp;color=6544BB"></a>
  <a href="https://discord.gg/3BJydgHnq9"><img alt="Discord" src="https://img.shields.io/badge/Discord-Orbit-5865F2?logo=discord&amp;logoColor=white"></a>
  <img alt="Windows" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-green">
</p>
<p align="center"><a href="README.md" lang="pt-BR">Português (Brasil)</a> · <strong>English</strong></p>

## What is Orbit?

Orbit is a Windows game launcher and achievement tracker with a space-inspired interface. Bring games from different sources together, track your progress, and customize your profile. The local library works without an account.

## Features

- **Unified library:** Steam, Steam Families, Epic Games, GOG Galaxy, local folders, manually added executables, and RetroAchievements history.
- **Game identification:** Steam metadata search, manual matching, and grouping multiple sources for the same game.
- **Playtime:** local session tracking, history, recent activity, and available playtime imported from Steam.
- **Achievements:** per-game progress, unlock diary, yearly recap, completed games, and games close to completion.
- **Notifications:** new unlock alerts with sound, progress, and rarity when available; compatible local achievement files, including Goldberg, CODEX, and RUNE formats.
- **RetroAchievements:** optional connection to import retro game progress, achievements, and activity. No emulators or ROMs are included.
- **Customization:** covers, icons, accent colors, favorites, avatar, and a profile with statistics and PC setup information.
- **Discord:** optional Rich Presence showing the current game and session progress.
- **OrbitGames:** optional folder for organizing and detecting games outside stores.

## Getting started

Version **0.5.0** is an early release; features and integrations may change. The application interface is in Brazilian Portuguese.

1. Check [Releases](https://github.com/dudumiranda3105/Orbit/releases) for published installers.
2. Download the NSIS (.exe) or MSI (.msi) installer for your Windows PC.
3. Open Orbit and sign in if available, or continue without an account.
4. Add a game in **Biblioteca** (Library), or use **Configurações → Pastas** (Settings → Folders) to detect local games.
5. Connect integrations in **Configurações → Contas e lojas** (Settings → Accounts and stores).

### Integrations

| Source | Functionality | Setup |
| --- | --- | --- |
| Steam | Library, identification, playtime, and achievements | Steam account; optional Web API key for additional data. |
| Steam Families | Shared games and member identification | Optional QR-code connection. |
| Epic Games / GOG Galaxy | Installed game detection | Local store installations. |
| Local folders | Game discovery, launching, and tracking | Add folders or executables. |
| RetroAchievements | Retro game history and achievements | Username and Web API key. |
| SteamGridDB | Alternative cover search | Optional API key. |
| Discord | Rich Presence | Enable in Settings → Discord. |

Data availability depends on profile permissions, external APIs, and supported file formats.

## Privacy

- The library, sessions, and achievements are stored locally in SQLite.
- Integration keys are kept in Windows Credential Manager.
- Sign-in and online profile synchronization are optional and use Supabase when configured.
- Discord is disabled by default. Enabling it with an Orbit account may make your avatar available through a public URL for Rich Presence.
- Game identification may send game or folder names to Steam search. Local error logs can include game names and file paths; review them before sharing. Error transmission through a webhook is optional.

## Development

**Stack:** Tauri 2, Rust, React 19, TypeScript, Vite, SQLite, and optional Supabase.

### Requirements

- Windows 10 or 11 and Node.js 22.12+ with npm.
- Rust with the MSVC toolchain and Visual Studio Build Tools / Desktop development with C++.
- Microsoft Edge WebView2 Runtime.

~~~powershell
git clone https://github.com/dudumiranda3105/Orbit.git
cd Orbit
npm ci
npm run tauri dev
~~~

### Tests and installers

| Task | Command |
| --- | --- |
| Run frontend tests | `npm test` |
| Build the frontend | `npm run build` |
| Run backend tests | `cargo test --manifest-path src-tauri/Cargo.toml --locked` |
| Build Windows installers | `npm run tauri build` |

Installers are generated under `src-tauri/target/release/bundle/nsis/` and `src-tauri/target/release/bundle/msi/`. The distribution includes the application, not games, ROMs, or personal credentials.

### Sign-in and online profiles

Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to your project's URL and public key. Follow the [Supabase guide](docs/supabase.md) to apply migrations and configure authentication. Never put `service_role` or secret keys into client-facing `VITE_` variables.

## Community

Join the [official Orbit Discord server](https://discord.gg/3BJydgHnq9) for news, questions, suggestions, and feedback.

## Contributing

Open a [GitHub issue](https://github.com/dudumiranda3105/Orbit/issues) to report a problem or suggest an improvement. Include your Orbit version, Windows version, and reproduction steps. Remove personal data from screenshots and logs.

Released under the [MIT license](LICENSE). Orbit is an independent project and is not affiliated with the integrated platforms.
