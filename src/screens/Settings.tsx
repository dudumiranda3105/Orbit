import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { DiscordLogo } from "@phosphor-icons/react";
import {
  ArrowsClockwise,
  Bell,
  Check,
  CheckCircle,
  Cloud,
  Code,
  Folder as FolderIcon,
  FolderPlus,
  Folders,
  ImageSquare,
  Info,
  Joystick,
  LockSimple,
  Palette,
  PlugsConnected,
  SignOut,
  Trash,
  Trophy,
  WarningCircle,
} from "../components/OrbitActionIcons";
import {
  getStoredSession,
  signOut as signOutCloud,
  syncOrbitAvatarToDiscord,
} from "../lib/supabase";
import { SteamFamilyConnect } from "../components/SteamFamilyConnect";
import { LogWebhook } from "../components/LogWebhook";
import {
  accountStatus,
  addFolder,
  detectSteam,
  getSettings,
  openLogFolder,
  listFolders,
  removeFolder,
  setFolderEnabled,
  setSecret,
  setSettings,
  unlinkSteamAccount,
  syncNow,
  testToast,
  type AccountStatus,
  type Folder,
  type LocalSteamUser,
  type Settings as SettingsData,
  type SyncProgress,
} from "../lib/api";
import { applyAccentVars, DEFAULT_ACCENT } from "../lib/accent";
import { background } from "../lib/media";
import { Segmented } from "../components/Segmented";
import { SourceIcon } from "../components/SourceIcon";
import { Toggle } from "../components/Toggle";

const ACCENTS = [
  { name: "Roxo", color: "#7b5cd6" },
  { name: "Azul", color: "#5b67ff" },
  { name: "Verde", color: "#10b981" },
  { name: "Rosa", color: "#ec4899" },
  { name: "Laranja", color: "#f97316" },
  { name: "Branco", color: "#f2f2f2" },
] as const;

const BASE_SECTIONS = [
  { id: "aparencia", label: "Aparência", Icon: Palette },
  { id: "contas", label: "Contas e lojas", Icon: PlugsConnected },
  { id: "pastas", label: "Pastas", Icon: Folders },
  { id: "notificacoes", label: "Notificações", Icon: Bell },
  { id: "discord", label: "Discord", Icon: DiscordLogo },
  { id: "sobre", label: "Sobre", Icon: Info },
] as const;

const DEV_SECTION = {
  id: "dev",
  label: "Desenvolvimento",
  Icon: Code,
} as const;

const PHASE_LABELS: Record<SyncProgress["phase"], string> = {
  steam: "Sincronizando biblioteca Steam…",
  stores: "Lendo lojas instaladas…",
  folders: "Verificando pastas locais…",
  idle: "",
};

function applyAccentNow(color: string) {
  const root = document.documentElement;
  const theme = root.dataset.theme === "light" ? "light" : "dark";
  applyAccentVars(root, color, theme);
}

function formatStoreStatus(s?: AccountStatus) {
  if (!s) return { cls: "no", text: "Verificando…" };
  if (s.state === "connected") {
    return { cls: "ok", text: s.detail };
  }
  if (s.state === "found") {
    const text = s.detail.toLowerCase().startsWith("encontrado")
      ? s.detail
      : `Encontrado, ${s.detail}`;
    return { cls: "ok", text };
  }
  if (s.state === "error") {
    return { cls: "err", text: s.detail };
  }
  return { cls: "no", text: s.detail };
}

export function Settings() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [cloudSession, setCloudSession] = useState(() => getStoredSession());
  useEffect(() => {
    const sync = () => setCloudSession(getStoredSession());
    window.addEventListener("orbit-auth", sync);
    return () => window.removeEventListener("orbit-auth", sync);
  }, []);
  const [activeNav, setActiveNav] = useState<string>("aparencia");
  const [steamIdDraft, setSteamIdDraft] = useState<string | null>(null);
  const [steamKey, setSteamKey] = useState("");
  const [editingSteamKey, setEditingSteamKey] = useState(false);
  const [steamKeySaved, setSteamKeySaved] = useState(false);
  const [steamKeyRemoved, setSteamKeyRemoved] = useState(false);
  const [familyTokenSaved, setFamilyTokenSaved] = useState(false);
  const [familyTokenRemoved, setFamilyTokenRemoved] = useState(false);
  const [gridKey, setGridKey] = useState("");
  const [editingGridKey, setEditingGridKey] = useState(false);
  const [gridKeySaved, setGridKeySaved] = useState(false);
  const [discordAppDraft, setDiscordAppDraft] = useState<string | null>(null);
  const [discordAppSaved, setDiscordAppSaved] = useState(false);
  const [syncState, setSyncState] = useState<SyncProgress | null>(null);
  const [syncMessage, setSyncMessage] = useState("");
  const [error, setError] = useState("");

  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: getSettings,
  });

  const { data: accounts = [] } = useQuery({
    queryKey: ["accounts"],
    queryFn: accountStatus,
  });

  const { data: folders = [] } = useQuery({
    queryKey: ["folders"],
    queryFn: listFolders,
  });

  const { data: steamDetected } = useQuery({
    queryKey: ["detect-steam"],
    queryFn: detectSteam,
  });

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const promise = listen<SyncProgress>("sync-progress", (e) => {
      if (!active) return;
      setSyncState(e.payload.phase === "idle" ? null : e.payload);
      if (e.payload.phase === "steam") setSyncMessage("");
      if (e.payload.phase === "idle") {
        if (e.payload.error) setError(e.payload.error);
        void client.invalidateQueries({ queryKey: ["accounts"] });
        void client.invalidateQueries({ queryKey: ["folders"] });
      }
    });
    return () => {
      active = false;
      void promise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [client]);

  const updateSettingsMut = useMutation({
    mutationFn: (patch: Partial<SettingsData>) => setSettings(patch),
    onSuccess: () => {
      setError("");
      void client.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => setError(String(e)),
  });

  const saveSteamMut = useMutation({
    mutationFn: async () => {
      if (steamKey.trim()) {
        await setSecret("steamApiKey", steamKey.trim());
        setSteamKey("");
        setSteamKeySaved(true);
        setSteamKeyRemoved(false);
        setEditingSteamKey(false);
      }
      if (!settings?.steamLocked) {
        const nextId = (steamIdDraft ?? settings?.steamId ?? "").trim();
        await setSettings(
          nextId
            ? { steamId: nextId, steamLocked: true }
            : { steamId: null },
        );
      }
      await syncNow();
    },
    onSuccess: () => {
      setError("");
      setSteamIdDraft(null);
      void client.invalidateQueries();
    },
    onError: (e) => setError(String(e)),
  });

  const unlinkSteam = useMutation({
    mutationFn: unlinkSteamAccount,
    onSuccess: async () => {
      setError("");
      setSteamIdDraft(null);
      await client.invalidateQueries();
    },
    onError: (e) => setError(String(e)),
  });

  const removeSteamKeyMut = useMutation({
    mutationFn: () => setSecret("steamApiKey", ""),
    onSuccess: () => {
      setError("");
      setSteamKey("");
      setSteamKeySaved(false);
      setSteamKeyRemoved(true);
      setEditingSteamKey(false);
      void client.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (e) => setError(String(e)),
  });

  const saveGridMut = useMutation({
    mutationFn: async () => {
      if (!gridKey.trim()) return;
      await setSecret("steamGridDbKey", gridKey.trim());
      setGridKey("");
      setGridKeySaved(true);
      setEditingGridKey(false);
    },
    onSuccess: () => {
      setError("");
      void client.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (e) => setError(String(e)),
  });

  const folderToggleMut = useMutation({
    mutationFn: ({ id, enabled }: { id: number; enabled: boolean }) =>
      setFolderEnabled(id, enabled),
    onSuccess: () => {
      setError("");
      void client.invalidateQueries({ queryKey: ["folders"] });
    },
    onError: (e) => setError(String(e)),
  });

  const folderRemoveMut = useMutation({
    mutationFn: (id: number) => removeFolder(id),
    onSuccess: () => {
      setError("");
      void client.invalidateQueries({ queryKey: ["folders"] });
    },
    onError: (e) => setError(String(e)),
  });

  const syncMut = useMutation({
    mutationFn: syncNow,
    onMutate: () => {
      setSyncMessage("");
      setError("");
    },
    onSuccess: (result) => {
      setError("");
      void client.invalidateQueries();
      switch (result?.status) {
        case "updated":
          setSyncMessage("Sincronização da Steam concluída.");
          break;
        case "no_account":
          setSyncMessage("Dados locais atualizados. Conecte uma conta para sincronizar com a Steam.");
          break;
        case "queued":
        case "cooling_down": {
          const when = new Date(result.retry_at * 1000).toLocaleString("pt-BR", {
            dateStyle: "short",
            timeStyle: "short",
          });
          setSyncMessage(`Varredura completa na fila. O Orbit pode iniciá-la a partir de ${when}.`);
          break;
        }
      }
    },
    onError: (e) => setError(String(e)),
  });

  const toastMut = useMutation({
    mutationFn: testToast,
    onError: (e) => setError(String(e)),
  });

  async function pickFolder(kind: Folder["kind"]) {
    setError("");
    try {
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === "string" && selected) {
        await addFolder(kind, selected);
        void client.invalidateQueries({ queryKey: ["folders"] });
      }
    } catch (e) {
      setError(String(e));
    }
  }

  const s: SettingsData = settings ?? {
    theme: "dark",
    accent: DEFAULT_ACCENT,
    startScreen: "home",
    notifyCard: true,
    notifyWindows: true,
    notifySound: true,
    notifyPosition: "bottom-right",
    autostart: true,
    steamId: null,
    steamLocked: false,
    discordRpc: false,
    discordRpcMode: "auto",
    discordAppId: "1584014895001632900",
  };
  const discordEnabled = s.discordRpc ?? false;
  const discordMode = s.discordRpcMode ?? "auto";
  const discordAppValue = discordAppDraft ?? s.discordAppId ?? "";
  const discordModeHelp =
    discordMode === "auto"
      ? "Mostra no Orbit apenas quando o jogo não estiver na lista de jogos detectados pelo Discord."
      : discordMode === "non_steam"
        ? "Ignora jogos da Steam e usa o Orbit só em emuladores e jogos sem loja."
        : "Sempre envia pelo Orbit com tempo de sessão e progresso de conquistas.";

  const byKind = (kind: AccountStatus["kind"]) =>
    accounts.find((a) => a.kind === kind);
  const steamAcc = byKind("steam");
  const gridAcc = byKind("steamgriddb");

  const hasSteamKey =
    !steamKeyRemoved &&
    (steamKeySaved ||
      (steamAcc !== undefined &&
      (steamAcc.hasKey !== undefined
        ? steamAcc.hasKey
        : steamAcc.state !== "missing_key")));
  const showSteamKeyInput = !hasSteamKey || editingSteamKey;
  const hasFamilyToken =
    !familyTokenRemoved &&
    (familyTokenSaved || Boolean(steamAcc?.hasFamilyToken));
  const detectedUsers: LocalSteamUser[] = steamDetected?.users ?? [];
  const lockedUser = detectedUsers.find((u) => u.steamId === s.steamId);
  const currentSteamDraft = steamIdDraft ?? s.steamId ?? "";

  const hasGridKey = gridKeySaved || gridAcc?.state === "connected";
  const showGridKeyInput = !hasGridKey || editingGridKey;

  const gameFolders = folders.filter((f) => f.kind === "games");
  const achFolders = folders.filter((f) => f.kind === "achievements");

  const steamBadge = formatStoreStatus(steamAcc);
  const isDev = Boolean(import.meta.env.DEV);
  const sections = isDev ? [...BASE_SECTIONS, DEV_SECTION] : BASE_SECTIONS;

  const syncPct =
    syncState && syncState.total > 0
      ? Math.min(100, Math.round((syncState.done / syncState.total) * 100))
      : undefined;

  return (
    <main className="wrap" id="config">
      <div className="title cfg-top">
        <div className="cfg-heading">
          <h1>Configurações</h1>
          <p>Personalize o visual, suas contas conectadas e pastas locais.</p>
        </div>
        <button
          type="button"
          className="btn soft sm sp"
          disabled={syncMut.isPending}
          onClick={() => syncMut.mutate()}
        >
          <ArrowsClockwise />
          {syncMut.isPending ? "Sincronizando…" : "Sincronizar agora"}
        </button>
      </div>

      {syncState && syncState.phase !== "idle" && (
        <div className="sync-bar" role="status">
          <div className="sync-bar-head">
            <span>{PHASE_LABELS[syncState.phase]}</span>
            {syncState.total > 0 && (
              <span>
                {syncState.done} de {syncState.total}
              </span>
            )}
          </div>
          <div
            className="bar"
            role="progressbar"
            aria-valuenow={syncPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <b style={{ width: (syncPct ?? 35) + "%" }} />
          </div>
          {syncState.error && <small role="alert">{syncState.error}</small>}
        </div>
      )}

      {syncMessage && <p role="status">{syncMessage}</p>}
      {error && <p role="alert">{error}</p>}

      <div className="cfg" style={{ marginTop: 22 }}>
        <nav className="cnav" aria-label="Seções de configurações">
          {sections.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className={
                (activeNav === id ? "on" : "") + (id === "dev" ? " dev" : "")
              }
              onClick={() => {
                setActiveNav(id);
                document
                  .getElementById("cfg-" + id)
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              <Icon size={20} weight={activeNav === id ? "fill" : "regular"} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="cfg-content">
          <section id="cfg-aparencia" className="sec card">
            <div className="sec-head">
              <h2>Aparência</h2>
              <p className="sec-desc">
                Tema, cor de destaque e comportamento ao abrir o Orbit.
              </p>
            </div>

            <div className="opt">
              <div className="tx">
                <b>Tema</b>
                <span>
                  Escuro deixa a arte dos jogos ocupar a tela toda.
                </span>
              </div>
              <Segmented
                value={s.theme}
                options={[
                  { value: "dark", label: "Escuro" },
                  { value: "light", label: "Claro" },
                  { value: "system", label: "Igual ao Windows" },
                ]}
                onChange={(theme) => updateSettingsMut.mutate({ theme })}
              />
            </div>

            <div className="opt">
              <div className="tx">
                <b>Cor de destaque</b>
                <span>
                  Usada no botão Jogar, nos selos 100% e nas conquistas raras.
                </span>
              </div>
              <div className="sw">
                {ACCENTS.map((a) => {
                  const selected =
                    s.accent.toLowerCase() === a.color.toLowerCase();
                  return (
                    <button
                      key={a.color}
                      type="button"
                      title={a.name}
                      aria-label={a.name}
                      aria-pressed={selected}
                      data-color={a.color}
                      className={selected ? "on" : ""}
                      style={{
                        background: a.color,
                        color: a.color === "#f2f2f2" ? "#111" : "#fff",
                      }}
                      onClick={() => {
                        applyAccentNow(a.color);
                        updateSettingsMut.mutate({ accent: a.color });
                      }}
                    >
                      {selected && <Check size={15} weight="bold" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="opt">
              <div className="tx">
                <b>Abrir o Orbit na</b>
                <span>Tela que aparece quando o app abre.</span>
              </div>
              <Segmented
                value={s.startScreen}
                options={[
                  { value: "home", label: "Home" },
                  { value: "library", label: "Biblioteca" },
                ]}
                onChange={(startScreen) =>
                  updateSettingsMut.mutate({ startScreen })
                }
              />
            </div>

            <div className="opt">
              <div className="tx">
                <b>Abrir junto com o Windows</b>
                <span>
                  Inicia minimizado na bandeja para acompanhar sessões e avisos.
                </span>
              </div>
              <Toggle
                label="Abrir junto com o Windows"
                hideLabel
                checked={s.autostart}
                onChange={(autostart) =>
                  updateSettingsMut.mutate({ autostart })
                }
              />
            </div>
          </section>

          <section id="cfg-contas" className="sec cfg-group">
            <div className="sec-head">
              <h2>Contas e lojas</h2>
              <p className="sec-desc">
                Conecte sua conta Orbit e as integrações de jogos e capas.
              </p>
            </div>

            <div className="card cfg-subcard">
              <div className="opt">
                <div className="lead">
                  <Cloud size={22} />
                </div>
                <div className="tx">
                  <b>Conta Orbit (Supabase)</b>
                  <span>
                    {cloudSession
                      ? `Conectado como ${cloudSession.user.username} (${cloudSession.user.email})`
                      : "Entre ou crie uma conta na nuvem pelo Supabase."}
                  </span>
                </div>
                <div className="opt-actions">
                  {cloudSession ? (
                    <button
                      type="button"
                      className="btn soft sm"
                      onClick={() => {
                        void signOutCloud().then(() => navigate("/entrar"));
                      }}
                    >
                      <SignOut size={16} />
                      Sair da conta
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn acc sm"
                      onClick={() => navigate("/entrar")}
                    >
                      Entrar ou criar conta
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="card cfg-subcard">
              <div className="opt">
                <div className="lead">
                  <SourceIcon kind="steam" size={22} />
                </div>
                <div className="tx">
                  <b>Steam</b>
                  <span>
                    Jogos instalados, tempo de jogo e conquistas sincronizados
                    automaticamente; adicione uma chave da Web API apenas se
                    quiser incluir jogos não instalados.
                  </span>
                </div>
                <div className={"st " + steamBadge.cls}>
                  {steamBadge.cls === "ok" && <CheckCircle weight="fill" />}
                  {steamBadge.cls === "err" && <WarningCircle weight="fill" />}
                  {steamBadge.text}
                </div>
              </div>

            {s.steamLocked && s.steamId ? (
              <div className="steam-locked-box cfg-steam-box">
                <div
                  className="av steam-user-av"
                  style={background(lockedUser?.avatar ?? null)}
                >
                  {!lockedUser?.avatar &&
                    (lockedUser?.personaName[0] || "S")}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b>{lockedUser?.personaName || s.steamId}</b>
                  <span>
                    {lockedUser?.accountName
                      ? `@${lockedUser.accountName} · `
                      : ""}
                    {s.steamId} · Conta principal vinculada
                  </span>
                </div>
                <span className="steam-lock-pill">
                  <LockSimple size={14} weight="fill" />
                  Travada
                </span>
                <button
                  className="btn soft sm"
                  disabled={unlinkSteam.isPending}
                  onClick={() => {
                    if (window.confirm("Desvincular conta da Steam? Os jogos e conquistas já salvos continuam aqui.")) {
                      unlinkSteam.mutate();
                    }
                  }}
                >
                  Desvincular conta
                </button>
              </div>
            ) : detectedUsers.length > 0 ? (
              <div className="cfg-steam-box">
                <div className="lbl" style={{ marginBottom: 8 }}>
                  Selecione sua conta principal da Steam
                </div>
                <div
                  className="steam-users"
                  role="radiogroup"
                  aria-label="Contas Steam detectadas"
                >
                  {detectedUsers.map((u) => {
                    const on = currentSteamDraft === u.steamId;
                    return (
                      <button
                        key={u.steamId}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        className={"steam-user-opt" + (on ? " on" : "")}
                        onClick={() => setSteamIdDraft(u.steamId)}
                      >
                        <div
                          className="av steam-user-av"
                          style={background(u.avatar)}
                        >
                          {!u.avatar &&
                            (u.personaName[0] || u.accountName[0] || "S")}
                        </div>
                        <div className="steam-user-tx">
                          <div className="steam-user-top">
                            <b>{u.personaName || u.accountName}</b>
                            {u.mostRecent && (
                              <span className="steam-tag">Recente</span>
                            )}
                          </div>
                          <span>
                            {u.accountName ? `@${u.accountName} · ` : ""}
                            {u.steamId}
                          </span>
                        </div>
                        <div
                          className={"platform-check" + (on ? " on" : "")}
                        >
                          {on && <CheckCircle size={20} weight="fill" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <p className="steam-lock-warn">
                  <LockSimple size={15} weight="bold" />
                  Para trocar de conta depois, desvincule a conta atual.
                </p>
              </div>
            ) : null}

            <form
              className="ra"
              onSubmit={(e) => {
                e.preventDefault();
                saveSteamMut.mutate();
              }}
            >
              {!s.steamLocked && (
                <div className="field">
                  <label htmlFor="steam-id">Perfil Steam</label>
                  <input
                    id="steam-id"
                    placeholder="ID, link ou nome do perfil"
                    value={currentSteamDraft}
                    onChange={(e) => setSteamIdDraft(e.target.value)}
                  />
                </div>
              )}
              {showSteamKeyInput ? (
                <div className="field">
                  <label htmlFor="steam-key">
                    Chave da Steam Web API (necessária para jogos não instalados)
                  </label>
                  <input
                    id="steam-key"
                    type="password"
                    autoComplete="off"
                    placeholder="Opcional: jogos não instalados"
                    value={steamKey}
                    onChange={(e) => setSteamKey(e.target.value)}
                  />
                </div>
              ) : (
                <div className="field key-saved">
                  <label>Chave da Steam Web API</label>
                  <div className="key-saved-row">
                    <span>Chave salva com segurança</span>
                    <button
                      type="button"
                      className="btn soft sm"
                      onClick={() => setEditingSteamKey(true)}
                    >
                      Trocar chave
                    </button>
                    <button
                      type="button"
                      className="btn soft sm"
                      disabled={removeSteamKeyMut.isPending}
                      onClick={() => removeSteamKeyMut.mutate()}
                    >
                      Remover chave
                    </button>
                  </div>
                </div>
              )}
              <SteamFamilyConnect
                connected={hasFamilyToken}
                onConnected={() => {
                  setFamilyTokenSaved(true);
                  setFamilyTokenRemoved(false);
                  void client.invalidateQueries({ queryKey: ["accounts"] });
                  syncMut.mutate();
                }}
                onDisconnected={() => {
                  setFamilyTokenSaved(false);
                  setFamilyTokenRemoved(true);
                  void client.invalidateQueries({ queryKey: ["accounts"] });
                }}
              />
              <button
                type="submit"
                className="btn acc sm"
                disabled={saveSteamMut.isPending}
              >
                {saveSteamMut.isPending
                  ? "Salvando…"
                  : s.steamLocked
                    ? "Salvar Steam"
                    : "Vincular e salvar Steam"}
              </button>
            </form>
            </div>

            <div className="card cfg-subcard">
              <div className="opt">
                <div className="lead">
                  <ImageSquare size={22} />
                </div>
                <div className="tx">
                  <b>SteamGridDB</b>
                  <span>Busca automática de capas para jogos sem loja.</span>
                </div>
                <div className={"st " + (hasGridKey ? "ok" : "no")}>
                  {hasGridKey && <CheckCircle weight="fill" />}
                  {hasGridKey ? "Chave configurada" : "Não configurado"}
                </div>
              </div>

            <form
              className="ra"
              onSubmit={(e) => {
                e.preventDefault();
                saveGridMut.mutate();
              }}
            >
              {showGridKeyInput ? (
                <>
                  <div className="field">
                    <label htmlFor="grid-key">Chave do SteamGridDB</label>
                    <input
                      id="grid-key"
                      type="password"
                      autoComplete="off"
                      placeholder="Cole a chave aqui"
                      value={gridKey}
                      onChange={(e) => setGridKey(e.target.value)}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn acc sm"
                    disabled={!gridKey.trim() || saveGridMut.isPending}
                  >
                    Salvar SteamGridDB
                  </button>
                </>
              ) : (
                <div className="key-saved-row">
                  <span>Chave salva com segurança</span>
                  <button
                    type="button"
                    className="btn soft sm"
                    onClick={() => setEditingGridKey(true)}
                  >
                    Trocar chave do SteamGridDB
                  </button>
                </div>
              )}
            </form>
            </div>

            <div className="card cfg-subcard">
              <div className="opt">
                <div className="lead">
                  <Joystick size={22} />
                </div>
                <div className="tx">
                  <b>RetroAchievements</b>
                  <span>
                    Conquistas de jogos retrô jogados em emuladores.
                  </span>
                </div>
                <div className="st no">Em breve</div>
              </div>
            </div>
          </section>

          <section id="cfg-pastas" className="sec cfg-group">
            <div className="sec-head">
              <h2>Pastas</h2>
              <p className="sec-desc">
                Gerencie onde o Orbit procura jogos e arquivos de conquistas.
              </p>
            </div>
            <div className="card cfg-subcard">
            <h3>Pastas de jogos</h3>
            <p className="sec-desc">
              Jogos fora das lojas. O Orbit procura os jogos nessas pastas e
              adiciona na Biblioteca.
            </p>
            {gameFolders.length ? (
              gameFolders.map((f) => (
                <div key={f.id} className="opt">
                  <div className="lead">
                    <FolderIcon size={24} />
                  </div>
                  <div className="tx">
                    <b>{f.path}</b>
                    <span>{f.summary}</span>
                  </div>
                  <Toggle
                    label={`Ativar pasta ${f.path}`}
                    hideLabel
                    checked={f.enabled}
                    onChange={(enabled) =>
                      folderToggleMut.mutate({ id: f.id, enabled })
                    }
                  />
                  <button
                    type="button"
                    className="btn soft sm icon-only"
                    aria-label={`Remover ${f.path}`}
                    onClick={() => folderRemoveMut.mutate(f.id)}
                  >
                    <Trash size={15} />
                  </button>
                </div>
              ))
            ) : (
              <p className="empty-list">Nenhuma pasta de jogos configurada.</p>
            )}
            <button
              type="button"
              className="btn soft sm"
              style={{ marginTop: 10 }}
              onClick={() => pickFolder("games")}
            >
              <FolderPlus />
              Adicionar pasta
            </button>
            </div>

            <div className="card cfg-subcard">
            <h3>Pastas de conquistas</h3>
            <p className="sec-desc">
              Onde ficam os arquivos de conquista dos emuladores. O Orbit
              observa essas pastas e avisa na hora em que uma conquista é
              desbloqueada.
            </p>
            {achFolders.length ? (
              achFolders.map((f) => (
                <div key={f.id} className="opt">
                  <div className="lead">
                    <Trophy size={24} />
                  </div>
                  <div className="tx">
                    <b>{f.path}</b>
                    <span>{f.summary}</span>
                  </div>
                  <Toggle
                    label={`Ativar pasta ${f.path}`}
                    hideLabel
                    checked={f.enabled}
                    onChange={(enabled) =>
                      folderToggleMut.mutate({ id: f.id, enabled })
                    }
                  />
                  <button
                    type="button"
                    className="btn soft sm icon-only"
                    aria-label={`Remover ${f.path}`}
                    onClick={() => folderRemoveMut.mutate(f.id)}
                  >
                    <Trash size={15} />
                  </button>
                </div>
              ))
            ) : (
              <p className="empty-list">
                Nenhuma pasta de conquistas configurada.
              </p>
            )}
            <button
              type="button"
              className="btn soft sm"
              style={{ marginTop: 10 }}
              onClick={() => pickFolder("achievements")}
            >
              <FolderPlus />
              Adicionar pasta
            </button>
            </div>
          </section>

          <section id="cfg-notificacoes" className="sec card">
            <div className="sec-head">
              <h2>Notificações</h2>
              <p className="sec-desc">
                Escolha como e onde os avisos de conquistas aparecem.
              </p>
            </div>

            <div className="opt">
              <div className="tx">
                <b>Aviso dentro do jogo</b>
                <span>
                  Cartão no canto da tela. Funciona em janela e em tela cheia
                  sem borda.
                </span>
              </div>
              <Toggle
                label="Aviso dentro do jogo"
                hideLabel
                checked={s.notifyCard}
                onChange={(notifyCard) =>
                  updateSettingsMut.mutate({ notifyCard })
                }
              />
            </div>

            <div className="opt">
              <div className="tx">
                <b>Notificação do Windows</b>
                <span>Também aparece na central de notificações.</span>
              </div>
              <Toggle
                label="Notificação do Windows"
                hideLabel
                checked={s.notifyWindows}
                onChange={(notifyWindows) =>
                  updateSettingsMut.mutate({ notifyWindows })
                }
              />
            </div>

            <div className="opt">
              <div className="tx">
                <b>Som</b>
                <span>Toca um som curto ao desbloquear.</span>
              </div>
              <Toggle
                label="Som"
                hideLabel
                checked={s.notifySound}
                onChange={(notifySound) =>
                  updateSettingsMut.mutate({ notifySound })
                }
              />
            </div>

            <div className="opt">
              <div className="tx">
                <b>Posição do aviso</b>
              </div>
              <Segmented
                value={s.notifyPosition}
                options={[
                  { value: "top-right", label: "Em cima à direita" },
                  { value: "bottom-right", label: "Embaixo à direita" },
                  { value: "bottom-left", label: "Embaixo à esquerda" },
                ]}
                onChange={(notifyPosition) =>
                  updateSettingsMut.mutate({ notifyPosition })
                }
              />
            </div>

          </section>

          <section id="cfg-discord" className="sec card">
            <div className="sec-head">
              <h2>
                <DiscordLogo size={20} weight="fill" />
                Discord
              </h2>
              <p className="sec-desc">
                Mostre o que você está jogando no seu perfil do Discord com tempo
                de sessão e progresso de conquistas.
              </p>
            </div>

            <div className="opt">
              <div className="tx">
                <b>Ativar Rich Presence</b>
                <span>
                  Seus amigos do Discord veem o que você joga e a tela aberta no
                  Orbit. Com conta no Orbit, sua foto vai para um endereço
                  público para aparecer lá.
                </span>
              </div>
              <Toggle
                label="Ativar Rich Presence"
                hideLabel
                checked={discordEnabled}
                onChange={(discordRpc) =>
                  updateSettingsMut.mutate(
                    { discordRpc },
                    {
                      onSuccess: () => {
                        if (discordRpc) void syncOrbitAvatarToDiscord(true);
                      },
                    },
                  )
                }
              />
            </div>

            <div className="opt">
              <div className="tx">
                <b>Quando mostrar pelo Orbit</b>
                <span>{discordModeHelp}</span>
              </div>
              <Segmented
                value={discordMode}
                options={[
                  { value: "auto", label: "Automático" },
                  { value: "non_steam", label: "Só fora da Steam" },
                  { value: "all", label: "Todos os jogos" },
                ]}
                onChange={(discordRpcMode) =>
                  updateSettingsMut.mutate({ discordRpcMode })
                }
              />
            </div>

            <div className="opt">
              <div className="tx">
                <div className="field" style={{ marginTop: 0 }}>
                  <label htmlFor="discord-app-id">
                    Application ID do Discord
                  </label>
                  <div className="opt-actions">
                    <input
                      id="discord-app-id"
                      type="text"
                      inputMode="numeric"
                      placeholder="Ex.: 1584014895001632900"
                      value={discordAppValue}
                      onChange={(e) => {
                        setDiscordAppSaved(false);
                        setDiscordAppDraft(e.target.value);
                      }}
                      style={{ maxWidth: 280 }}
                    />
                    <button
                      type="button"
                      className="btn soft sm"
                      disabled={updateSettingsMut.isPending}
                      onClick={() => {
                        const trimmed = discordAppValue.trim();
                        updateSettingsMut.mutate(
                          { discordAppId: trimmed || null },
                          {
                            onSuccess: () => {
                              setDiscordAppDraft(null);
                              setDiscordAppSaved(Boolean(trimmed));
                            },
                          },
                        );
                      }}
                    >
                      {discordAppSaved ? (
                        <>
                          <Check size={15} weight="bold" />
                          Salvo
                        </>
                      ) : (
                        "Salvar"
                      )}
                    </button>
                  </div>
                </div>
                <span style={{ display: "block", marginTop: 8 }}>
                  Crie um app grátis chamado <strong>Orbit</strong> no{" "}
                  <button
                    type="button"
                    className="link-inline"
                    onClick={() =>
                      void openUrl("https://discord.com/developers/applications")
                    }
                  >
                    Discord Developer Portal
                  </button>{" "}
                  e cole o Application ID aqui (somente números).
                </span>
              </div>
            </div>
          </section>

          <section id="cfg-sobre" className="sec card">
            <div className="sec-head">
              <h2>Sobre</h2>
            </div>
            <div className="opt">
              <div className="tx">
                <b>Orbit</b>
                <span>Versão 0.1.0 · Licença MIT</span>
              </div>
            </div>
            <div className="opt">
              <div className="tx">
                <b>Privacidade</b>
                <span>
                  Sua biblioteca e suas conquistas ficam neste PC. Com conta no
                  Orbit, seu e-mail, nome e bio vão para a nuvem. A foto só vai
                  com o Discord ligado.
                </span>
              </div>
            </div>
            <div className="opt">
              <div className="tx">
                <b>Registro de erros</b>
                <span>
                  Se algo der errado, mande o arquivo orbit.log desta pasta. Ele
                  pode citar nomes de jogos e pastas, mas não guarda suas chaves.
                </span>
              </div>
              <button
                type="button"
                className="btn soft sm"
                onClick={() =>
                  void openLogFolder().catch((e) => setError(String(e)))
                }
              >
                Abrir pasta
              </button>
            </div>
            <LogWebhook />
          </section>

          {isDev && (
            <section id="cfg-dev" className="sec card cfg-dev">
              <div className="sec-head">
                <h2>
                  <Code size={18} />
                  Desenvolvimento
                </h2>
                <p className="sec-desc">
                  Ferramentas internas e diagnóstico do Orbit (visível apenas em
                  ambiente de desenvolvimento).
                </p>
              </div>
              <div className="opt">
                <div className="tx">
                  <b>Configuração inicial</b>
                  <span>
                    Reabre o assistente de primeira execução para testar o fluxo
                    de onboarding.
                  </span>
                </div>
                <button
                  type="button"
                  className="btn soft sm"
                  onClick={() => navigate("/entrar?etapa=conectar")}
                >
                  Testar configuração inicial
                </button>
              </div>
              <div className="opt">
                <div className="tx">
                  <b>Aviso de conquista</b>
                  <span>
                    Dispara uma notificação de teste usando a posição e o som
                    atuais.
                  </span>
                </div>
                <button
                  type="button"
                  className="btn soft sm"
                  disabled={toastMut.isPending}
                  onClick={() => toastMut.mutate()}
                >
                  Testar aviso
                </button>
              </div>
              <div className="opt">
                <div className="tx">
                  <b>Diagnóstico</b>
                  <span>
                    SteamID: {s.steamId || "não definido"} · Família:{" "}
                    {hasFamilyToken ? "conectada" : "desconectada"} · Sync:{" "}
                    {syncState?.phase || "idle"}
                  </span>
                </div>
                <span className="cfg-dev-badge">DEV</span>
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
