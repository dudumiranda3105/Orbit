import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { Database, DiscordLogo } from "@phosphor-icons/react";
import {
  ArrowsClockwise,
  Bell,
  Code,
  Folder as FolderIcon,
  Folders,
  Info,
  Palette,
  PlugsConnected,
  applyAccentVars,
  DEFAULT_ACCENT,
  Button,
} from "../../ui";
import {
  getStoredSession,
  signOut as signOutCloud,
  syncOrbitAvatarToDiscord,
} from "../../lib/services/supabase";
import {
  accountStatus,
  addFolder,
  createOrbitGames,
  orbitGamesSuggestion,
  detectSteam,
  getSettings,
  home,
  openLogFolder,
  listFolders,
  removeFolder,
  setFolderEnabled,
  setSecret,
  setSettings,
  unlinkSteamAccount,
  syncNow,
  testToast,
  type Folder,
  type Settings as SettingsData,
  type SyncProgress,
} from "../../lib/services/api";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog";
import { SourceIcon } from "../../components/shared/SourceIcon";
import { SettingsOrbit } from "../../components/settings/SettingsOrbit";
import { Aparencia } from "../../components/settings/Aparencia";
import { Contas } from "../../components/settings/Contas";
import { Desenvolvimento } from "../../components/settings/Desenvolvimento";
import { Discord } from "../../components/settings/Discord";
import { LocalData } from "../../components/settings/LocalData";
import { OrbitAccount } from "../../components/settings/OrbitAccount";
import { Notificacoes } from "../../components/settings/Notificacoes";
import { Pastas } from "../../components/settings/Pastas";
import { Sobre } from "../../components/settings/Sobre";
import { SyncBar } from "../../components/settings/SyncBar";
import type { SectionId } from "../../components/settings/parts";

const BASE_SECTIONS = [
  { id: "aparencia", label: "Aparência", Icon: Palette },
  { id: "contas", label: "Contas e lojas", Icon: PlugsConnected },
  { id: "pastas", label: "Pastas", Icon: Folders },
  { id: "notificacoes", label: "Notificações", Icon: Bell },
  { id: "discord", label: "Discord", Icon: DiscordLogo },
  { id: "dados", label: "Dados locais", Icon: Database },
  { id: "sobre", label: "Sobre", Icon: Info },
] as const;

const DEV_SECTION = { id: "dev", label: "Desenvolvimento", Icon: Code } as const;

type Confirming = { kind: "unlink" } | { kind: "key" } | { kind: "folder"; folder: Folder };

export function Settings() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [cloudSession, setCloudSession] = useState(() => getStoredSession());
  useEffect(() => {
    const sync = () => setCloudSession(getStoredSession());
    window.addEventListener("orbit-auth", sync);
    return () => window.removeEventListener("orbit-auth", sync);
  }, []);
  // Quem manda para cá pode pedir a seção.
  const asked = (useLocation().state as { section?: SectionId } | null)?.section;
  const [section, setSection] = useState<SectionId>(asked ?? "aparencia");
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [steamIdDraft, setSteamIdDraft] = useState<string | null>(null);
  const [steamKeySaved, setSteamKeySaved] = useState(false);
  const [steamKeyRemoved, setSteamKeyRemoved] = useState(false);
  const [familyTokenSaved, setFamilyTokenSaved] = useState(false);
  const [familyTokenRemoved, setFamilyTokenRemoved] = useState(false);
  const [gridKeySaved, setGridKeySaved] = useState(false);
  const [syncState, setSyncState] = useState<SyncProgress | null>(
    () => client.getQueryData<SyncProgress | null>(["sync-progress"]) ?? null,
  );
  const [syncMessage, setSyncMessage] = useState("");
  const [error, setError] = useState("");
  // quem chega pedindo uma seção também leva o foco até ela
  const [focusOn, setFocusOn] = useState<SectionId | null>(asked ?? null);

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

  // "Outro local": só o botão Criar efetiva a escolha.
  const [orbitParent, setOrbitParent] = useState<string>();
  const {
    data: orbit,
    isError: orbitFailed,
    isSuccess: orbitLoaded,
    isPlaceholderData: orbitChecking,
  } = useQuery({
    queryKey: ["orbit-games", orbitParent ?? null],
    queryFn: () => orbitGamesSuggestion(orbitParent),
    // Enquanto o outro lugar é consultado, a linha não some.
    placeholderData: keepPreviousData,
  });
  // Lugar que não dá para consultar: volta ao último que deu certo.
  const goodOrbitParent = useRef<string>(undefined);
  useEffect(() => {
    if (orbitLoaded && !orbitChecking) goodOrbitParent.current = orbitParent;
    if (orbitFailed && orbitParent !== goodOrbitParent.current) {
      setOrbitParent(goodOrbitParent.current);
      setError("Não foi possível usar esse local.");
    }
  }, [orbitLoaded, orbitChecking, orbitFailed, orbitParent]);

  const { data: steamDetected } = useQuery({
    queryKey: ["detect-steam"],
    queryFn: detectSteam,
  });

  // Mesma consulta da Home e do topo: traz o formato escolhido para a foto.
  const { data: homeData } = useQuery({ queryKey: ["home"], queryFn: home });

  // Depois de apagar algo, o botão usado some: o foco vai para o título da seção.
  // Roda depois de o diálogo devolver o foco a quem o abriu.
  useEffect(() => {
    if (!focusOn) return;
    document.querySelector<HTMLElement>(`#so-${focusOn} h2`)?.focus({ preventScroll: true });
    setFocusOn(null);
  }, [focusOn]);

  useEffect(() => {
    if (!syncMessage) return;
    const timer = window.setTimeout(() => setSyncMessage(""), 5000);
    return () => window.clearTimeout(timer);
  }, [syncMessage]);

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

  const saveProfileMut = useMutation({
    mutationFn: async () => {
      const nextId = (steamIdDraft ?? settings?.steamId ?? "").trim();
      await setSettings(
        nextId ? { steamId: nextId, steamLocked: true } : { steamId: null },
      );
      await syncNow();
    },
    onMutate: () => setError(""),
    onSuccess: () => {
      setSteamIdDraft(null);
      void client.invalidateQueries();
    },
    onError: (e) => setError(String(e)),
  });

  const saveKeyMut = useMutation({
    mutationFn: async ({ value }: { value: string; done: () => void }) => {
      await setSecret("steamApiKey", value);
      setSteamKeySaved(true);
      setSteamKeyRemoved(false);
      await syncNow();
    },
    onMutate: () => setError(""),
    onSuccess: (_, { done }) => {
      done();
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
      setSteamKeySaved(false);
      setSteamKeyRemoved(true);
      void client.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (e) => setError(String(e)),
  });

  const saveGridMut = useMutation({
    mutationFn: ({ value }: { value: string; done: () => void }) =>
      setSecret("steamGridDbKey", value),
    onSuccess: (_, { done }) => {
      setError("");
      setGridKeySaved(true);
      done();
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
      void client.invalidateQueries({ queryKey: ["orbit-games"] });
    },
    onError: (e) => setError(String(e)),
  });

  const createOrbitMut = useMutation({
    mutationFn: createOrbitGames,
    onSuccess: () => {
      setError("");
      setFocusOn("pastas");
      void client.invalidateQueries({ queryKey: ["folders"] });
      void client.invalidateQueries({ queryKey: ["orbit-games"] });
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

  async function pickOrbitParent() {
    setError("");
    try {
      const parent = await open({ directory: true, multiple: false });
      if (typeof parent === "string" && parent) setOrbitParent(parent);
    } catch (e) {
      setError(String(e));
    }
  }

  const s: SettingsData = settings ?? {
    accent: DEFAULT_ACCENT,
    startScreen: "home",
    notifyCard: true,
    notifyWindows: true,
    notifySound: true,
    notifyPosition: "bottom-right",
    autostart: false,
    steamId: null,
    steamLocked: false,
    discordRpc: false,
    discordRpcMode: "auto",
    discordAppId: "1584014895001632900",
  };
  const patch = (p: Partial<SettingsData>) => updateSettingsMut.mutate(p);
  const steamAcc = accounts.find((a) => a.kind === "steam");
  const gridAcc = accounts.find((a) => a.kind === "steamgriddb");

  const hasSteamKey =
    !steamKeyRemoved &&
    (steamKeySaved ||
      (steamAcc !== undefined &&
      (steamAcc.hasKey !== undefined
        ? steamAcc.hasKey
        : steamAcc.state !== "missing_key")));
  const hasFamilyToken =
    !familyTokenRemoved &&
    (familyTokenSaved || Boolean(steamAcc?.hasFamilyToken));
  const hasGridKey = gridKeySaved || gridAcc?.state === "connected";
  const isDev = Boolean(import.meta.env.DEV);
  const sections = isDev ? [...BASE_SECTIONS, DEV_SECTION] : BASE_SECTIONS;
  const closeConfirm = () => setConfirming(null);

  function changeSection(id: SectionId) {
    setSection(id);
    const scroller = document.querySelector(".app-window");
    if (scroller && scroller.scrollTop > 0) scroller.scrollTop = 0;
  }

  return (
    <main className="wrap" id="configuracoes">
      <div className="so-top">
        <h1>Configurações</h1>
        <Button disabled={syncMut.isPending} onClick={() => syncMut.mutate()}>
          <ArrowsClockwise size={18} />
          {syncMut.isPending ? "Sincronizando…" : "Sincronizar agora"}
        </Button>
      </div>

      <SyncBar
        progress={syncState}
        message={syncMessage}
        error={error}
        onCloseError={() => {
          setError("");
          setSyncState((p) => (p ? { ...p, error: null } : p));
        }}
      />

      <div className="so-layout">
        <SettingsOrbit sections={sections} active={section} onChange={changeSection} />
        <div>
          <Aparencia
            active={section}
            settings={s}
            onAccent={(accent) => {
              applyAccentVars(document.documentElement, accent);
              patch({ accent });
            }}
            onPatch={patch}
          />
          <Contas
            active={section}
            orbitAccount={<OrbitAccount session={cloudSession} />}
            settings={s}
            steam={steamAcc}
            users={steamDetected?.users ?? []}
            avatarShape={homeData?.card.avatarShape ?? "round"}
            profileDraft={steamIdDraft}
            onProfileDraft={setSteamIdDraft}
            savingProfile={saveProfileMut.isPending}
            onSaveProfile={() => saveProfileMut.mutate()}
            unlinking={unlinkSteam.isPending}
            onUnlink={() => setConfirming({ kind: "unlink" })}
            hasSteamKey={hasSteamKey}
            savingKey={saveKeyMut.isPending}
            onSaveKey={(value, done) => saveKeyMut.mutate({ value, done })}
            onRemoveKey={() => setConfirming({ kind: "key" })}
            hasFamilyToken={hasFamilyToken}
            onFamilyConnected={() => {
              setFamilyTokenSaved(true);
              setFamilyTokenRemoved(false);
              void client.invalidateQueries({ queryKey: ["accounts"] });
              syncMut.mutate();
            }}
            onFamilyDisconnected={() => {
              setFamilyTokenSaved(false);
              setFamilyTokenRemoved(true);
              setFocusOn("contas");
              void client.invalidateQueries({ queryKey: ["accounts"] });
            }}
            hasGridKey={hasGridKey}
            savingGrid={saveGridMut.isPending}
            onSaveGrid={(value, done) => saveGridMut.mutate({ value, done })}
            retro={accounts.find((a) => a.kind === "retro")}
            onRetroChanged={() => void client.invalidateQueries({ queryKey: ["accounts"] })}
            onRetroConnected={() => {
              setFocusOn("contas");
              void client.invalidateQueries({ queryKey: ["accounts"] });
            }}
            onRetroDisconnected={() => {
              setFocusOn("contas");
              void client.invalidateQueries({ queryKey: ["accounts"] });
            }}
          />
          <Pastas
            active={section}
            folders={folders}
            orbit={orbit}
            orbitFailed={orbitFailed}
            checkingOrbit={orbitChecking}
            creating={createOrbitMut.isPending}
            onCreateOrbit={() => createOrbitMut.mutate(orbitParent)}
            onPickOrbitParent={() => void pickOrbitParent()}
            onPick={pickFolder}
            onToggle={(id, enabled) => folderToggleMut.mutate({ id, enabled })}
            onRemove={(folder) => setConfirming({ kind: "folder", folder })}
          />
          <Notificacoes
            active={section}
            settings={s}
            onPatch={patch}
            testing={toastMut.isPending}
            onTest={() => toastMut.mutate()}
          />
          <Discord
            active={section}
            settings={s}
            onEnable={(discordRpc) =>
              updateSettingsMut.mutate(
                { discordRpc },
                {
                  onSuccess: () => {
                    if (discordRpc) void syncOrbitAvatarToDiscord(true);
                  },
                },
              )
            }
            onMode={(discordRpcMode) => patch({ discordRpcMode })}
          />
          <LocalData active={section} />
          <Sobre
            active={section}
            onOpenLog={() => {
              setError("");
              void openLogFolder().catch((e) => setError(String(e)));
            }}
          />
          {isDev && (
            <Desenvolvimento
              active={section}
              session={cloudSession}
              onSignOut={() => void signOutCloud().then(() => navigate("/entrar"))}
              onSignIn={() => navigate("/entrar")}
              onSetup={() => navigate("/entrar?etapa=conectar")}
              appId={s.discordAppId ?? ""}
              saving={updateSettingsMut.isPending}
              onSaveAppId={(discordAppId, done) =>
                updateSettingsMut.mutate({ discordAppId }, { onSuccess: done })
              }
              diagnostic={`SteamID: ${s.steamId || "não definido"}. Família: ${
                hasFamilyToken ? "conectada" : "desconectada"
              }. Sincronização: ${syncState?.phase || "idle"}.`}
            />
          )}
        </div>
      </div>

      {confirming?.kind === "unlink" && (
        <ConfirmDialog
          title="Desvincular a Steam?"
          text="O Orbit para de sincronizar com a Steam. Os jogos e conquistas já salvos continuam aqui."
          confirmLabel="Desvincular"
          icon={<SourceIcon kind="steam" size={34} />}
          busy={unlinkSteam.isPending}
          onConfirm={() => unlinkSteam.mutate(undefined, {
              onSuccess: () => setFocusOn("contas"),
              onSettled: closeConfirm,
            })}
          onClose={closeConfirm}
        />
      )}
      {confirming?.kind === "key" && (
        <ConfirmDialog
          title="Remover a chave da Steam?"
          text="O Orbit apaga a chave salva neste PC. Sem ela, jogos que não estão instalados deixam de ser buscados."
          confirmLabel="Remover chave"
          icon={<PlugsConnected size={34} />}
          busy={removeSteamKeyMut.isPending}
          onConfirm={() => removeSteamKeyMut.mutate(undefined, {
              onSuccess: () => setFocusOn("contas"),
              onSettled: closeConfirm,
            })}
          onClose={closeConfirm}
        />
      )}
      {confirming?.kind === "folder" && (
        <ConfirmDialog
          title="Remover esta pasta?"
          text={
            confirming.folder.auto
              ? "O Orbit para de procurar sozinho nesta pasta. Nenhum arquivo é apagado do seu PC."
              : `O Orbit deixa de procurar em ${confirming.folder.path}. Nenhum arquivo é apagado do seu PC.`
          }
          confirmLabel="Remover pasta"
          icon={<FolderIcon size={34} />}
          busy={folderRemoveMut.isPending}
          onConfirm={() =>
            folderRemoveMut.mutate(confirming.folder.id, {
              onSuccess: () => setFocusOn("pastas"),
              onSettled: closeConfirm,
            })
          }
          onClose={closeConfirm}
        />
      )}
    </main>
  );
}
