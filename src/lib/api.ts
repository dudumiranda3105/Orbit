import { invoke } from "@tauri-apps/api/core";
export type SourceKind =
  | "steam"
  | "steam_family"
  | "epic"
  | "gog"
  | "emu"
  | "folder"
  | "manual";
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
  origin: "steam" | "gog" | "emu" | null;
  gameUnlocked?: number | null;
  gameTotal?: number | null;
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
}
export interface ActivityDay {
  date: string;
  minutes: number;
  unlocks: number;
  level: 0 | 1 | 2 | 3 | 4;
}
export interface HomeView {
  hero: GameDetail | null;
  continueList: GameCard[];
  completed?: GameCard[];
  card: {
    name: string;
    avatar: string | null;
    yearMinutes: number;
    achievements: number;
    complete: number;
    activity: ActivityDay[];
  };
  recent: AchievementView[];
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
export interface ProfileView {
  name: string;
  avatar: string | null;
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
  mostPlayed: { game: GameCard; minutes: number }[];
  rarest: AchievementView[];
  bySource: { origin: string; count: number }[];
}
export interface Settings {
  theme: "dark" | "light" | "system";
  accent: string;
  startScreen: "home" | "library";
  notifyCard: boolean;
  notifyWindows: boolean;
  notifySound: boolean;
  notifyPosition: "top-right" | "bottom-right" | "bottom-left";
  autostart: boolean;
  steamId: string | null;
  steamLocked?: boolean;
  discordRpc?: boolean;
  discordRpcMode?: "auto" | "non_steam" | "all";
  discordAppId?: string | null;
}
export interface AccountStatus {
  kind: "steam" | "epic" | "gog" | "steamgriddb";
  state: "connected" | "found" | "not_found" | "missing_key" | "error";
  detail: string;
  count: number | null;
  hasKey?: boolean;
  hasFamilyToken?: boolean;
}
export interface Folder {
  id: number;
  kind: "games" | "achievements";
  path: string;
  enabled: boolean;
  summary: string;
}
export interface ExeInspection {
  suggestedName: string;
  covers: string[];
  emu: { emulator: string; count: number; appid: number } | null;
}
export interface SyncProgress {
  phase: "steam" | "stores" | "folders" | "idle";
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
  Pick<ProfileView, "name" | "avatar" | "banner" | "bio">
>;
export interface ManualGame {
  exePath: string;
  name: string;
  cover: string | null;
  appid?: number;
  achievementsDir?: string;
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
export const listFolders = () => invoke<Folder[]>("list_folders");
export const addFolder = (kind: Folder["kind"], path: string) =>
  invoke<number>("add_folder", { kind, path });
export const setFolderEnabled = (id: number, enabled: boolean) =>
  invoke<void>("set_folder_enabled", { id, enabled });
export const removeFolder = (id: number) =>
  invoke<void>("remove_folder", { id });
export const inspectExe = (path: string) =>
  invoke<ExeInspection>("inspect_exe", { path });
export const addManualGame = (game: ManualGame) =>
  invoke<number>("add_manual_game", { game });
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
export const detectSteam = () => invoke<SteamDetection>("detect_steam");
