import { invoke } from "@tauri-apps/api/core";
export type SourceKind =
  | "steam"
  | "steam_family"
  | "epic"
  | "gog"
  | "emu"
  | "folder"
  | "manual"
  | "retro";
export interface FamilyOwner {
  steamId: string;
  name: string;
  avatar: string | null;
}
export interface GameCard {
  id: number;
  name: string;
  steamAppid?: number | null;
  cover: string | null;
  sources: SourceKind[];
  installed: boolean;
  hidden: boolean;
  minutes: number;
  unlocked: number;
  total: number;
  complete: boolean;
  finished?: boolean;
  folder?: string | null;
  lastPlayed: number | null;
  sharedBy?: FamilyOwner[];
  /** Ícone do jogo (caminho local ou endereço). */
  icon?: string | null;
  /** Sem número da Steam e só com origens de fora das lojas: perguntar qual é o jogo. */
  needsIdentify?: boolean;
}
export interface LocalSteamUser {
  steamId: string;
  personaName: string;
  accountName: string;
  mostRecent: boolean;
  avatar: string | null;
}
export interface SteamDetection {
  found: boolean;
  steamDir: string | null;
  steamId: string | null;
  personaName: string | null;
  installedCount: number;
  users?: LocalSteamUser[];
}
export interface AchievementView {
  id: number;
  gameId: number;
  gameName: string;
  apiName: string;
  name: string;
  description: string;
  icon: string | null;
  iconGray: string | null;
  globalPct: number | null;
  unlockedAt: number | null;
  origin: "steam" | "gog" | "emu" | "retro" | null;
  /** Onde foi ganha, com a origem mostrada primeiro. Data 0 é desconhecida. */
  origins?: { origin: "steam" | "gog" | "emu" | "retro"; unlockedAt: number | null }[];
  gameUnlocked?: number | null;
  gameTotal?: number | null;
  /** Secreta na Steam: a descrição fica escondida até ser ganha. */
  hidden?: boolean;
}
export interface SourceView {
  id: number;
  kind: SourceKind;
  storeId: string;
  installDir: string | null;
  exePath: string | null;
}
export interface GameDetail extends GameCard {
  hero: string | null;
  logo: string | null;
  finished: boolean;
  rating: number | null;
  favoriteRank: number | null;
  hidden: boolean;
  firstPlayed: number | null;
  lastSession?: {
    startedAt: number;
    endedAt: number;
    minutes: number;
    unlocks: number;
  } | null;
  folder: string | null;
  rarest: AchievementView | null;
  achievements: AchievementView[];
  sourceList: SourceView[];
  epicNotice: boolean;
  /** Console do jogo retrô, ex.: "Mega Drive / Genesis". */
  platform: string | null;
}
export interface ActivityDay {
  date: string;
  minutes: number;
  unlocks: number;
  level: 0 | 1 | 2 | 3 | 4;
}
/** Jogo com 100%: `closedAt` é a data da última conquista (segundos), se houver. */
export type ClosedGame = GameCard & { closedAt: number | null };
export interface HomeView {
  hero: GameDetail | null;
  continueList: GameCard[];
  completed?: ClosedGame[];
  card: {
    name: string;
    avatar: string | null;
    avatarShape?: AvatarShape;
    yearMinutes: number;
    achievements: number;
    complete: number;
    activity: ActivityDay[];
  };
  recent: AchievementView[];
}
export interface OverviewGame {
  id: number;
  name: string;
  steamAppid: number | null;
  cover: string | null;
  hero: string | null;
  total: number;
  unlocked: number;
  /** Data (segundos) da última conquista, só em jogo com 100%. */
  closedAt: number | null;
}
export interface AchievementsOverview {
  games: OverviewGame[];
  near: NearGame[];
  /** Tempo jogado por dia local ("AAAA-MM-DD") e jogo. */
  play: PlayDay[];
}
/** Jogo quase fechado, com as conquistas mais comuns que faltam. */
export interface NearGame {
  gameId: number;
  installed: boolean;
  /** Tem origem Steam da própria conta, então dá para instalar. */
  steam: boolean;
  next: Pick<AchievementView, "id" | "name" | "description" | "icon" | "globalPct" | "hidden">[];
}
export interface PlayDay {
  day: string;
  gameId: number;
  minutes: number;
}
export interface SessionView {
  id: number;
  gameId: number;
  gameName: string;
  startedAt: number;
  endedAt: number;
  minutes: number;
}
export interface SetupItem {
  icon: string;
  name: string;
  kind: string;
}
/** Formato da foto da pessoa: redonda ou quadrada de cantos arredondados. */
export type AvatarShape = "round" | "square";
export interface ProfileView {
  name: string;
  avatar: string | null;
  avatarShape?: AvatarShape;
  banner: string | null;
  bio: string;
  accounts: SourceKind[];
  accountNames?: Partial<Record<SourceKind, string | null>>;
  counts: {
    games: number;
    finished: number;
    complete: number;
    achievements: number;
    minutes: number;
  };
  favorites: GameCard[];
  recent: (GameCard & { rating: number | null })[];
  trophies: AchievementView[];
  playingNow: GameCard | null;
  year: { games: number; finished: number; minutes: number };
  highlights: {
    topSource: SourceKind | null;
    avgMinutesPerGame: number;
    completePct: number;
    completeCount: number;
    rarest: AchievementView | null;
  };
  setup: SetupItem[];
  activity90: ActivityDay[];
}
export interface StatsView {
  minutes: number;
  games: number;
  achievements: number;
  complete: number;
  avgCompletion: number;
  activityYear: ActivityDay[];
  mostPlayed: { game: GameCard; minutes: number; hero: string | null }[];
  rarest: AchievementView[];
  bySource: { origin: string; count: number }[];
}
export interface Settings {
  accent: string;
  startScreen: "home" | "library";
  notifyCard: boolean;
  notifyWindows: boolean;
  notifySound: boolean;
  notifyPosition: "top-right" | "bottom-right" | "bottom-left";
  autostart: boolean;
  autostartChosen?: boolean;
  steamId: string | null;
  steamLocked?: boolean;
  discordRpc?: boolean;
  discordRpcMode?: "auto" | "non_steam" | "all";
  discordAppId?: string | null;
}
export interface AccountStatus {
  kind: "steam" | "epic" | "gog" | "steamgriddb" | "retro";
  state: "connected" | "found" | "not_found" | "missing_key" | "error";
  detail: string;
  count: number | null;
  hasKey?: boolean;
  hasFamilyToken?: boolean;
  /** Só no RetroAchievements: a conta ligada. */
  user?: string | null;
}
export interface Folder {
  id: number;
  kind: "games" | "achievements";
  path: string;
  enabled: boolean;
  summary: string;
  /** Lugar comum de emulador que o Orbit cadastrou sozinho. */
  auto?: boolean;
}
export interface OrbitGamesSuggestion {
  /** Onde a pasta seria criada. */
  path: string;
  exists: boolean;
  oneDrive: boolean;
  /** Pasta OrbitGames já cadastrada. */
  current: string | null;
}
export interface ExeInspection {
  suggestedName: string;
  covers: string[];
  emu: { emulator: string; count: number; appid: number } | null;
}
export interface SteamMatch {
  appid: number;
  name: string;
  /** Capa em pé; quando o jogo não tem, a imagem deitada da loja. Pode vir "" (sem imagem). */
  cover: string;
  wide: string | null;
}
export interface IdentifyResult {
  /** "certain" dispensa perguntar; "suggestion" tem de perguntar. */
  status: "certain" | "suggestion" | "none" | "offline";
  /** O melhor primeiro, no máximo 6. */
  matches: SteamMatch[];
  names: string[];
}
export interface SyncProgress {
  phase: "steam" | "stores" | "folders" | "retro" | "idle";
  done: number;
  total: number;
  error: string | null;
}
export type Origin = NonNullable<AchievementView["origin"]>;
export interface GameFilter {
  source?: SourceKind;
  steamOrigin?: "own" | "family" | "history";
  installedOnly: boolean;
  includeHidden: boolean;
  sort: "recent" | "name" | "hours" | "completion";
}
export type GamePatch = Partial<
  Pick<
    GameDetail,
    | "name"
    | "cover"
    | "hero"
    | "logo"
    | "hidden"
    | "finished"
    | "rating"
    | "favoriteRank"
  > & { steamAppid: number | null; exePath: string; sourceId: number }
>;
export type ProfilePatch = Partial<
  Pick<ProfileView, "name" | "avatar" | "avatarShape" | "banner" | "bio">
>;
export interface ManualGame {
  exePath: string;
  name: string;
  cover: string | null;
  appid?: number;
  achievementsDir?: string;
  /** A pessoa escolheu este jogo na tela: se o `.exe` já existia com outro número, vale este. */
  confirmed?: boolean;
}
export interface Events {
  "sync-progress": SyncProgress;
  unlock: AchievementView;
  "library-changed": null;
  "game-started": { gameId: number };
  "game-ended": {
    gameId: number;
    sourceId: number;
    start: number;
    end: number;
  };
}
export const home = () => invoke<HomeView>("home");
export const listGames = (filter: GameFilter) =>
  invoke<GameCard[]>("list_games", { filter });
export const getGame = (id: number) => invoke<GameDetail>("get_game", { id });
export const updateGame = (id: number, patch: GamePatch) =>
  invoke<void>("update_game", { id, patch });
export const splitSource = (sourceId: number) =>
  invoke<number>("split_source", { sourceId });
export const launchGame = (id: number) => invoke<void>("launch_game", { id });
export const openGameFolder = (id: number) =>
  invoke<void>("open_game_folder", { id });
export interface LogWebhookStatus {
  connected: boolean;
  error: string | null;
}
export const getLogWebhookStatus = () =>
  invoke<LogWebhookStatus | null>("log_webhook_status");
/** Vazio desconecta. O endereço vai para o cofre do Windows e não volta para a tela. */
export const setLogWebhook = (url: string) =>
  invoke<void>("set_log_webhook", { url });
export const openLogFolder = () => invoke<void>("open_log_folder");
export const detectPcSpecs = () =>
  invoke<SetupItem[]>("detect_pc_specs");
export const installGame = (id: number) => invoke<void>("install_game", { id });
export const recentUnlocks = (limit: number, origin?: Origin) =>
  invoke<AchievementView[]>("recent_unlocks", { limit, origin });
export const unlockTimeline = (origin?: Origin) =>
  invoke<AchievementView[]>("unlock_timeline", { origin });
export const achievementsOverview = () =>
  invoke<AchievementsOverview>("achievements_overview");
export const recentSessions = (limit = 100) =>
  invoke<SessionView[]>("recent_sessions", { limit });
export const getProfile = () => invoke<ProfileView>("get_profile");
export const updateProfile = (patch: ProfilePatch) =>
  invoke<void>("update_profile", { patch });
export const setSetup = (items: SetupItem[]) =>
  invoke<void>("set_setup", { items });
export const getStats = () => invoke<StatsView>("get_stats");
export const getSettings = () => invoke<Settings>("get_settings");
export const setSettings = (patch: Partial<Settings>) =>
  invoke<void>("set_settings", { patch }).then(() => {
    window.dispatchEvent(new Event("orbit-settings"));
  });
export const setSecret = (
  key: "steamApiKey" | "steamFamilyToken" | "steamGridDbKey",
  value: string,
) => invoke<void>("set_secret", { key, value });
export interface QrSession {
  clientId: string;
  requestId: string;
  challengeUrl: string;
  intervalSecs: number;
}
export interface QrPollResult {
  status: "pending" | "approved";
  newClientId?: string | null;
  newChallengeUrl?: string | null;
  hadRemoteInteraction?: boolean;
  accountName?: string;
}
export const steamFamilyQrBegin = () =>
  invoke<QrSession>("steam_family_qr_begin");
export const steamFamilyQrPoll = (clientId: string, requestId: string) =>
  invoke<QrPollResult>("steam_family_qr_poll", { clientId, requestId });
export const steamFamilyDisconnect = () =>
  invoke<void>("steam_family_disconnect");
export const accountStatus = () => invoke<AccountStatus[]>("account_status");
export const retroConnect = (user: string, key: string) =>
  invoke<{ user: string }>("retro_connect", { user, key });
/** Apaga a chave e a conta; os jogos e conquistas ficam. */
export const retroDisconnect = () => invoke<void>("retro_disconnect");
export const retroSync = () => invoke<void>("retro_sync");
/** Sem `id`, a página de onde se copia a chave. */
export const openRetroPage = (id: number | null) =>
  invoke<void>("open_retro_page", { id });
export const listFolders = () => invoke<Folder[]>("list_folders");
export const addFolder = (kind: Folder["kind"], path: string) =>
  invoke<number>("add_folder", { kind, path });
export const setFolderEnabled = (id: number, enabled: boolean) =>
  invoke<void>("set_folder_enabled", { id, enabled });
export const removeFolder = (id: number) =>
  invoke<void>("remove_folder", { id });
/** Sem `parent`, o lugar em Documentos. Não cria nada. */
export const orbitGamesSuggestion = (parent?: string) =>
  invoke<OrbitGamesSuggestion>("orbit_games_suggestion", { parent: parent ?? null });
/** Sem `parent`, cria em Documentos. */
export const createOrbitGames = (parent?: string) =>
  invoke<Folder>("create_orbit_games", { parent: parent ?? null });
export const inspectExe = (path: string) =>
  invoke<ExeInspection>("inspect_exe", { path });
export const addManualGame = (game: ManualGame) =>
  invoke<number>("add_manual_game", { game });
/** `query` é o texto digitado, um link da loja ou o número. Não grava nada. */
export const identifyGame = (args: {
  exePath?: string;
  gameId?: number;
  query?: string;
}) => invoke<IdentifyResult>("identify_game", args);
/** Devolve o id do jogo que ficou: pode ser outro, se os dois foram juntados. */
export const setGameAppid = (gameId: number, appid: number, name?: string) =>
  invoke<{ gameId: number }>("set_game_appid", { gameId, appid, name });
export const dismissIdentify = (gameId: number) =>
  invoke<void>("dismiss_identify", { gameId });
export const searchCovers = (name: string) =>
  invoke<string[]>("search_covers", { name });
export const pickImage = (
  target: "cover" | "avatar" | "banner",
  gameId?: number,
) => invoke<string | null>("pick_image", { target, gameId });
export const testToast = () => invoke<void>("test_toast");
export type SteamSyncResult =
  | { status: "updated" | "no_account" }
  | { status: "queued" | "cooling_down"; retry_at: number };

export const syncNow = () => invoke<SteamSyncResult>("sync_now");
export const unlinkSteamAccount = () => invoke<void>("unlink_steam_account");
/** "Agora não" na Steam: o Orbit deixa de vincular sozinho a única conta deste PC. */
export const skipLocalSteam = () => invoke<void>("skip_local_steam");
export const detectSteam = () => invoke<SteamDetection>("detect_steam");
