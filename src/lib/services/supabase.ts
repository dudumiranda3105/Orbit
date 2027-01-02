export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export interface AuthUser {
  id: string;
  email: string;
  username: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: AuthUser;
}

export type AuthMode = "authenticated" | "offline" | "unauthenticated";

const CONFIG_KEY = "orbit.supabase.config";
const SESSION_KEY = "orbit.auth.session";
const OFFLINE_KEY = "orbit.auth.offline";

function normalizeUrl(url: string) {
  return url.trim().replace(/\/+$/, "");
}

export function getSupabaseConfig(): SupabaseConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SupabaseConfig>;
      if (parsed.url && parsed.anonKey) {
        return {
          url: normalizeUrl(parsed.url),
          anonKey: parsed.anonKey.trim(),
        };
      }
    }
  } catch {
    // ignore malformed local storage
  }
  const envUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const envKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;
  if (envUrl && envKey) {
    return { url: normalizeUrl(envUrl), anonKey: envKey.trim() };
  }
  return null;
}

export function saveSupabaseConfig(cfg: SupabaseConfig) {
  const clean = {
    url: normalizeUrl(cfg.url),
    anonKey: cfg.anonKey.trim(),
  };
  if (!clean.url || !clean.anonKey) {
    throw new Error("Informe a URL e a chave pública (anon key) do Supabase.");
  }
  if (!/^https:\/\/[a-z0-9.-]+/i.test(clean.url)) {
    throw new Error("A URL do Supabase precisa começar com https://");
  }
  localStorage.setItem(CONFIG_KEY, JSON.stringify(clean));
  return clean;
}

export function clearSupabaseConfig() {
  localStorage.removeItem(CONFIG_KEY);
}

export function getStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as AuthSession;
    if (s?.accessToken && s?.user?.email) return s;
  } catch {
    // ignore
  }
  return null;
}

export function isOfflineBypass(): boolean {
  return localStorage.getItem(OFFLINE_KEY) === "1";
}

export function setOfflineBypass(enabled: boolean) {
  if (enabled) localStorage.setItem(OFFLINE_KEY, "1");
  else localStorage.removeItem(OFFLINE_KEY);
  window.dispatchEvent(new Event("orbit-auth"));
}

const nowSec = () => Math.floor(Date.now() / 1000);

// Sessão que ainda vale ou que dá para renovar com o refresh token.
function isUsable(s: AuthSession) {
  return s.expiresAt > nowSec() || Boolean(s.refreshToken);
}

export function getAuthMode(): AuthMode {
  const s = getStoredSession();
  if (s && isUsable(s)) return "authenticated";
  if (isOfflineBypass()) return "offline";
  // Sem projeto Supabase configurado não existe login: abre direto no modo local.
  if (!getSupabaseConfig()) return "offline";
  return "unauthenticated";
}

// Sobe a cada gravação/limpeza de sessão: uma renovação que começou antes não pode sobrescrever.
let epoch = 0;

function storeSession(session: AuthSession | null, silent = false) {
  epoch++;
  resetRefreshBackoff();
  if (session) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    localStorage.removeItem(OFFLINE_KEY);
  } else {
    localStorage.removeItem(SESSION_KEY);
  }
  if (!silent) window.dispatchEvent(new Event("orbit-auth"));
}

/** Avisa o app que a sessão mudou (usado pela tela de entrada ao terminar a configuração inicial). */
export function notifyAuthChanged() {
  window.dispatchEvent(new Event("orbit-auth"));
}

class AuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function translateError(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "E-mail ou senha incorretos.";
  }
  if (lower.includes("user already registered")) {
    return "Este e-mail já está cadastrado.";
  }
  if (lower.includes("email not confirmed")) {
    return "Confirme seu e-mail antes de entrar.";
  }
  if (lower.includes("password should be at least")) {
    return "A senha precisa ter pelo menos 6 caracteres.";
  }
  if (lower.includes("invalid email") || lower.includes("unable to validate email")) {
    return "Informe um e-mail válido.";
  }
  if (lower.includes("rate limit") || lower.includes("too many requests")) {
    return "Muitas tentativas. Aguarde um instante e tente de novo.";
  }
  if (lower.includes("signups not allowed") || lower.includes("signup is disabled")) {
    return "O cadastro está desativado neste projeto Supabase.";
  }
  if (lower.includes("refresh token")) {
    return "Sua sessão venceu. Entre de novo.";
  }
  return "Não foi possível concluir com o Supabase. Tente de novo em instantes.";
}

interface RawAuthResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  user?: {
    id: string;
    email?: string;
    user_metadata?: { username?: string; name?: string };
  };
  error_description?: string;
  msg?: string;
  message?: string;
}

function toSession(data: RawAuthResponse): AuthSession | null {
  if (!data.access_token || !data.user) return null;
  const email = data.user.email || "";
  const username =
    data.user.user_metadata?.username ||
    data.user.user_metadata?.name ||
    email.split("@")[0] ||
    "Jogador";
  const expiresAt =
    data.expires_at ??
    Math.floor(Date.now() / 1000) + (data.expires_in ?? 3600);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? "",
    expiresAt,
    user: { id: data.user.id, email, username },
  };
}

async function authFetch(
  path: string,
  init: RequestInit,
  cfg?: SupabaseConfig | null,
): Promise<RawAuthResponse> {
  const active = cfg ?? getSupabaseConfig();
  if (!active) {
    throw new Error(
      "Configure a URL e a chave do seu projeto Supabase para continuar.",
    );
  }
  let res: Response;
  try {
    res = await fetch(`${active.url}/auth/v1${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        apikey: active.anonKey,
        ...(init.headers || {}),
      },
    });
  } catch {
    throw new AuthError(
      "Sem conexão com o Supabase. Verifique a URL e sua internet.",
      0,
    );
  }
  const text = await res.text();
  let data: RawAuthResponse = {};
  try {
    data = text ? (JSON.parse(text) as RawAuthResponse) : {};
  } catch {
    if (!res.ok) {
      throw new AuthError(
        `O Supabase respondeu com erro ${res.status}. Tente de novo em instantes.`,
        res.status,
      );
    }
    throw new AuthError("Resposta inesperada do Supabase. Tente de novo.", res.status);
  }
  if (!res.ok) {
    const msg = data.error_description || data.msg || data.message || "";
    throw new AuthError(translateError(msg), res.status);
  }
  return data;
}

export async function signInWithPassword(
  email: string,
  password: string,
): Promise<AuthSession> {
  const data = await authFetch("/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email: email.trim(), password }),
  });
  const session = toSession(data);
  if (!session) throw new Error("Resposta de login inválida do Supabase.");
  // silencioso: a tela de entrada avisa o app quando terminar o fluxo (notifyAuthChanged)
  storeSession(session, true);
  return session;
}

export async function signUpWithPassword(
  email: string,
  password: string,
  username: string,
): Promise<{ session: AuthSession | null; needsConfirmation: boolean }> {
  const cleanName = username.trim();
  const data = await authFetch("/signup", {
    method: "POST",
    body: JSON.stringify({
      email: email.trim(),
      password,
      data: { username: cleanName, name: cleanName },
    }),
  });
  const session = toSession(data);
  if (session) {
    storeSession(session, true);
    return { session, needsConfirmation: false };
  }
  return { session: null, needsConfirmation: true };
}

export async function requestPasswordRecovery(email: string) {
  await authFetch("/recover", {
    method: "POST",
    body: JSON.stringify({ email: email.trim() }),
  });
}

export async function verifyRecoveryCode(email: string, code: string): Promise<string> {
  try {
    const data = await authFetch("/verify", {
      method: "POST",
      body: JSON.stringify({ type: "recovery", email: email.trim(), token: code.trim() }),
    });
    if (data.access_token) return data.access_token;
  } catch (e) {
    if (!(e instanceof AuthError) || ![400, 401, 403, 422].includes(e.status)) throw e;
  }
  throw new Error("Código inválido ou expirado. Confira o e-mail ou solicite outro código.");
}

export async function updateRecoveredPassword(token: string, password: string) {
  const cfg = getSupabaseConfig();
  const headers = { Authorization: `Bearer ${token}` };
  await authFetch("/user", { method: "PUT", headers, body: JSON.stringify({ password }) }, cfg);
  await authFetch("/logout", { method: "POST", headers }, cfg).catch(() => {});
}

export async function deleteOrbitAccount(expectedUserId: string) {
  const cfg = getSupabaseConfig();
  const session = await ensureFreshSession();
  if (!cfg || session?.user.id !== expectedUserId) {
    throw new Error("Entre novamente para excluir sua conta.");
  }
  const res = await fetch(`${cfg.url}/functions/v1/delete-account`, {
    method: "POST",
    headers: { apikey: cfg.anonKey, Authorization: `Bearer ${session.accessToken}` },
  }).catch(() => null);
  if (!res?.ok) throw new Error("Não foi possível excluir a conta online. Tente de novo em instantes.");
  if (getStoredSession()?.user.id === expectedUserId) {
    localStorage.removeItem(AVATAR_SYNC_KEY);
    localStorage.removeItem(OFFLINE_KEY);
    storeSession(null);
    const { invoke, isTauri } = await import("@tauri-apps/api/core");
    if (isTauri()) await invoke("set_discord_avatar_url", { url: null }).catch(() => {});
  }
}

export async function signOut(): Promise<void> {
  const session = getStoredSession();
  const cfg = getSupabaseConfig();
  if (session && cfg) {
    try {
      await authFetch(
        "/logout",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${session.accessToken}` },
        },
        cfg,
      );
    } catch {
      // always clear local session even if offline
    }
  }
  storeSession(null);
  localStorage.removeItem(OFFLINE_KEY);
  window.dispatchEvent(new Event("orbit-auth"));
}

export interface CloudProfile {
  id: string;
  username: string;
  bio: string;
}

let refreshing: Promise<AuthSession | null> | null = null;
let refreshFailures = 0;
let backoffUntil = 0;
const BACKOFF_STEPS = [5, 15, 60];

/** Zera a espera entre tentativas (nova sessão, saída da conta e testes). */
export function resetRefreshBackoff() {
  refreshFailures = 0;
  backoffUntil = 0;
}

/** Segundos até a próxima tentativa de renovação depois de falhas transitórias (0 = sem espera). */
export function refreshBackoffSeconds(): number {
  if (refreshFailures === 0) return 0;
  return BACKOFF_STEPS[Math.min(refreshFailures, BACKOFF_STEPS.length) - 1];
}

const SERVER_UNREACHABLE =
  "Não deu pra falar com o servidor agora. Vou tentar de novo daqui a pouco.";

/** Troca o refresh token por uma sessão nova. Devolve null se não deu. */
export function refreshSession(): Promise<AuthSession | null> {
  // refresh tokens são de uso único: uma renovação por vez
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const current = getStoredSession();
    const cfg = getSupabaseConfig();
    if (!current || !cfg || !current.refreshToken) return null;
    const startEpoch = epoch;
    try {
      const data = await authFetch(
        "/token?grant_type=refresh_token",
        {
          method: "POST",
          body: JSON.stringify({ refresh_token: current.refreshToken }),
        },
        cfg,
      );
      const next = toSession({
        ...data,
        user: data.user ?? {
          id: current.user.id,
          email: current.user.email,
          user_metadata: { username: current.user.username },
        },
      });
      if (!next) throw new AuthError("Resposta inesperada do Supabase.", 502);
      if (epoch !== startEpoch) return null; // saiu ou entrou de novo no meio
      const hadFailures = refreshFailures > 0;
      refreshFailures = 0;
      backoffUntil = 0;
      storeSession(next, true);
      if (hadFailures) window.dispatchEvent(new Event("orbit-cloud-ok"));
      return next;
    } catch (e) {
      const status = e instanceof AuthError ? e.status : 0;
      // Só um 400/401/403 do Supabase significa refresh token inválido ou já usado.
      if (status === 400 || status === 401 || status === 403) {
        if (epoch === startEpoch) storeSession(null);
        return null;
      }
      // Terminou depois de sair ou entrar de novo: não conta para a sessão nova.
      if (epoch !== startEpoch) return null;
      // Rede, 5xx, 429 ou corpo estranho: mantém a sessão e tenta de novo com espera maior.
      refreshFailures++;
      backoffUntil = Date.now() + refreshBackoffSeconds() * 1000;
      window.dispatchEvent(
        new CustomEvent("orbit-cloud-error", { detail: SERVER_UNREACHABLE }),
      );
      return null;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Renova respeitando a espera depois de falha transitória. */
async function refreshGated(): Promise<AuthSession | null> {
  if (Date.now() < backoffUntil) return null;
  return refreshSession();
}

/** Renova antes de vencer (margem de 60 s). */
export async function ensureFreshSession(): Promise<AuthSession | null> {
  const s = getStoredSession();
  if (!s) return null;
  if (s.expiresAt - 60 > nowSec()) return s;
  const next = await refreshGated();
  if (next) return next;
  // refresh recusado limpa a sessão: relê em vez de devolver a antiga
  const now = getStoredSession();
  return now && now.expiresAt > nowSec() ? now : null;
}

async function authedRest(
  path: string,
  init: RequestInit,
  session?: AuthSession | null,
): Promise<Response> {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error("sem-config");
  let active = session ?? (await ensureFreshSession());
  if (!active) throw new Error(getStoredSession()?.refreshToken ? "sem-servidor" : "sem-sessao");
  const run = (token: string) =>
    fetch(`${cfg.url}/rest/v1${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        apikey: cfg.anonKey,
        Authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
    });
  let res = await run(active.accessToken);
  if (res.status === 401) {
    // se outra chamada já renovou, usa a sessão nova em vez de rotacionar o token de novo
    const stored = getStoredSession();
    const next =
      stored && stored.accessToken !== active.accessToken
        ? stored
        : await refreshGated();
    if (!next) throw new Error(getStoredSession()?.refreshToken ? "sem-servidor" : "sem-sessao");
    active = next;
    res = await run(active.accessToken);
  }
  return res;
}

export async function fetchCloudProfile(
  session?: AuthSession | null,
): Promise<CloudProfile | null> {
  const active = session ?? getStoredSession();
  if (!active) return null;
  try {
    const res = await authedRest(
      `/profiles?id=eq.${encodeURIComponent(active.user.id)}&select=id,username,bio`,
      {},
      session ?? undefined,
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as CloudProfile[];
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export interface CloudSaveResult {
  ok: boolean;
  error?: string;
}

const CLOUD_FAIL =
  "Não consegui salvar seu perfil na nuvem. As mudanças ficaram só neste PC.";
const CLOUD_EXPIRED =
  "Sua sessão venceu e o perfil não foi para a nuvem. Entre de novo para sincronizar.";

export async function saveCloudProfile(patch: {
  username?: string;
  bio?: string;
  avatar_url?: string;
}): Promise<CloudSaveResult> {
  const active = getStoredSession();
  const cfg = getSupabaseConfig();
  // modo local: nada a enviar
  if (!active || !cfg) return { ok: true };
  let error: string | null = null;
  try {
    const res = await authedRest(
      `/profiles?id=eq.${encodeURIComponent(active.user.id)}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(patch),
      },
    );
    if (!res.ok) {
      error = CLOUD_FAIL;
    } else {
      const rows = (await res.json().catch(() => null)) as unknown[] | null;
      if (!Array.isArray(rows) || rows.length === 0) error = CLOUD_FAIL;
    }
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    error =
      m === "sem-sessao"
        ? CLOUD_EXPIRED
        : m === "sem-servidor"
          ? SERVER_UNREACHABLE
          : CLOUD_FAIL;
  }
  if (error) {
    window.dispatchEvent(new CustomEvent("orbit-cloud-error", { detail: error }));
    return { ok: false, error };
  }
  window.dispatchEvent(new Event("orbit-cloud-ok"));
  return { ok: true };
}

const AVATAR_SYNC_KEY = "orbit.discord.avatar.sync";

export async function uploadCloudAvatar(
  bytes: Uint8Array,
  contentType: string,
  ext: string,
): Promise<string | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;
  let session = getStoredSession();
  if (!session) return null;
  if (session.expiresAt <= nowSec() + 15) {
    session = await ensureFreshSession();
    if (!session) return null;
  }
  const cleanExt = ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "png";
  const path = `${session.user.id}/avatar.${cleanExt}`;
  const res = await fetch(`${cfg.url}/storage/v1/object/avatars/${path}`, {
    method: "POST",
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
      "Content-Type": contentType,
      "x-upsert": "true",
    },
    body: new Blob([new Uint8Array(bytes)], { type: contentType }),
  });
  if (!res.ok) return null;
  return `${cfg.url}/storage/v1/object/public/avatars/${path}?v=${Date.now()}`;
}

export async function syncOrbitAvatarToDiscord(force = false): Promise<void> {
  const session = getStoredSession();
  const cfg = getSupabaseConfig();
  if (!session || !cfg) return;
  try {
    const { invoke, isTauri } = await import("@tauri-apps/api/core");
    if (!isTauri()) return;
    // A foto vai para um endereço público: só com o Discord ligado pela pessoa.
    const prefs = await invoke<{ discordRpc?: boolean } | null>("get_settings");
    if (!prefs?.discordRpc) return;
    const file = await invoke<{
      bytes: number[];
      contentType: string;
      ext: string;
      source: string;
    } | null>("read_avatar_file");
    if (!file) {
      if (force) {
        await invoke("set_discord_avatar_url", { url: null });
        localStorage.removeItem(AVATAR_SYNC_KEY);
      }
      return;
    }
    const cacheVal = `${session.user.id}|${file.source}`;
    if (!force && localStorage.getItem(AVATAR_SYNC_KEY) === cacheVal) return;
    if (getStoredSession()?.user.id !== session.user.id) return;
    const publicUrl = await uploadCloudAvatar(
      new Uint8Array(file.bytes),
      file.contentType,
      file.ext,
    );
    if (!publicUrl || getStoredSession()?.user.id !== session.user.id) return;
    await saveCloudProfile({ avatar_url: publicUrl });
    if (getStoredSession()?.user.id !== session.user.id) return;
    await invoke("set_discord_avatar_url", { url: publicUrl });
    localStorage.setItem(AVATAR_SYNC_KEY, cacheVal);
  } catch {
    // silently skip when offline or avatar > 2MB
  }
}
