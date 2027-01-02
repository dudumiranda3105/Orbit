import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import {
  HashRouter,
  Link,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router-dom";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { isTauri, invoke } from "@tauri-apps/api/core";
import * as api from "./lib/services/api";
import { useAppUpdate } from "./lib/services/updates";
import { applyAccentVars, Button, DEFAULT_ACCENT, SkyDialog } from "./ui";
import {
  ensureFreshSession,
  refreshBackoffSeconds,
  getAuthMode,
  getStoredSession,
  syncOrbitAvatarToDiscord,
  type AuthMode,
} from "./lib/services/supabase";
import { TopBar } from "./components/layout/TopBar";
import { Footer } from "./components/layout/Footer";
import { OrbitSplash, type WindowTransitionPhase } from "./components/layout/OrbitSplash";
import { Home } from "./screens/home/Home";
import { Library } from "./screens/library/Library";
import { GameDetail } from "./screens/games/GameDetail";
import { Achievements } from "./screens/achievements/Achievements";
import { Profile } from "./screens/profile/Profile";
import { Settings } from "./screens/settings/Settings";
import { Auth } from "./screens/auth/Auth";
import { Updates } from "./screens/updates/Updates";

const SYNC_TEXT: Record<api.SyncProgress["phase"], string> = {
  stores: "Procurando jogos instalados…",
  folders: "Verificando pastas de jogos…",
  steam: "Sincronizando Steam…",
  retro: "Buscando no RetroAchievements…",
  idle: "",
};

const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 30000, refetchOnWindowFocus: false },
  },
});
// Sem ninguém lendo, o padrão apagaria o andamento no meio de uma sincronização longa.
client.setQueryDefaults(["sync-progress"], { gcTime: Infinity });
function ThemeProvider({ children }: { children: ReactNode }) {
  const { data, isPending, refetch } = useQuery({
    queryKey: ["settings"],
    queryFn: api.getSettings,
  });
  const [ready, start] = useState(false);
  useLayoutEffect(() => {
    if (isPending) return;
    if (!ready) {
      if (!window.location.hash && data?.startScreen === "library")
        window.location.replace("#/biblioteca");
      start(true);
    }
    applyAccentVars(document.documentElement, data?.accent || DEFAULT_ACCENT);
    const refresh = () => void refetch();
    window.addEventListener("orbit-settings", refresh);
    return () => window.removeEventListener("orbit-settings", refresh);
  }, [data, isPending, ready, refetch]);
  return ready ? children : null;
}
function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function Shell() {
  const { pathname } = useLocation();
  const client = useQueryClient();
  const update = useAppUpdate();
  const [authMode, setAuthMode] = useState<AuthMode>(() => getAuthMode());
  const [syncBar, setSyncBar] = useState<api.SyncProgress | null>(null);
  const [cloudError, setCloudError] = useState("");
  const [closeNotice, setCloseNotice] = useState(false);
  const [startupPending, setStartupPending] = useState(false);
  const [startupDismissed, setStartupDismissed] = useState(false);
  const [startupError, setStartupError] = useState("");
  const { data: settings } = useQuery({ queryKey: ["settings"], queryFn: api.getSettings });
  const [windowPhase, setWindowPhase] = useState<WindowTransitionPhase>(() =>
    isTauri() && !prefersReducedMotion() ? "enter" : "idle",
  );
  useEffect(() => {
    if (!isTauri()) return;
    let enterTimer: ReturnType<typeof setTimeout> | undefined;
    let exitTimer: ReturnType<typeof setTimeout> | undefined;
    let closing = false;
    const playEnter = () => {
      if (prefersReducedMotion()) {
        setWindowPhase("idle");
        return;
      }
      clearTimeout(enterTimer);
      clearTimeout(exitTimer);
      closing = false;
      setWindowPhase("idle");
      requestAnimationFrame(() => {
        setWindowPhase("enter");
        enterTimer = setTimeout(() => setWindowPhase("idle"), 1400);
      });
    };
    if (!prefersReducedMotion()) {
      enterTimer = setTimeout(() => setWindowPhase("idle"), 1400);
    }
    const hideWindow = () => {
      if (closing) return;
      if (prefersReducedMotion()) {
        void invoke("hide_to_tray").catch(console.error);
        return;
      }
      closing = true;
      clearTimeout(enterTimer);
      clearTimeout(exitTimer);
      setWindowPhase("exit");
      exitTimer = setTimeout(() => {
        void invoke("hide_to_tray")
          .catch(console.error)
          .finally(() => {
            closing = false;
            setWindowPhase("idle");
          });
      }, 920);
    };
    const onRequestClose = () => {
      if (localStorage.getItem("orbit.trayNotice") !== "1") setCloseNotice(true);
      else hideWindow();
    };
    const revealUnlisten = listen("orbit-reveal", playEnter);
    const closeUnlisten = listen("orbit-request-close", onRequestClose);
    window.addEventListener("orbit-request-close", onRequestClose);
    return () => {
      clearTimeout(enterTimer);
      clearTimeout(exitTimer);
      window.removeEventListener("orbit-request-close", onRequestClose);
      void revealUnlisten.then((off) => off());
      void closeUnlisten.then((off) => off());
    };
  }, []);
  useEffect(() => {
    const onErr = (e: Event) =>
      setCloudError(String((e as CustomEvent<string>).detail || ""));
    const onOk = () => setCloudError("");
    window.addEventListener("orbit-cloud-error", onErr);
    window.addEventListener("orbit-cloud-ok", onOk);
    return () => {
      window.removeEventListener("orbit-cloud-error", onErr);
      window.removeEventListener("orbit-cloud-ok", onOk);
    };
  }, []);
  useEffect(() => {
    // renova a sessão do Supabase um pouco antes de vencer
    let timer: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    const schedule = () => {
      clearTimeout(timer);
      const s = getStoredSession();
      if (!s || !s.refreshToken) return;
      const wait = Math.max(
        5,
        refreshBackoffSeconds(),
        s.expiresAt - 60 - Math.floor(Date.now() / 1000),
      );
      timer = setTimeout(
        () => {
          void ensureFreshSession().then(() => {
            if (alive) schedule();
          });
        },
        Math.min(wait, 3000) * 1000,
      );
    };
    schedule();
    window.addEventListener("orbit-auth", schedule);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener("orbit-auth", schedule);
    };
  }, []);
  useEffect(() => {
    const sync = () => {
      const next = getAuthMode();
      setAuthMode(next);
      if (next === "authenticated") void syncOrbitAvatarToDiscord();
    };
    const refresh = () => {
      void client.invalidateQueries();
      if (getAuthMode() === "authenticated") void syncOrbitAvatarToDiscord();
    };
    if (authMode === "authenticated") void syncOrbitAvatarToDiscord();
    window.addEventListener("orbit-auth", sync);
    window.addEventListener("orbit-profile-updated", refresh);
    return () => {
      window.removeEventListener("orbit-auth", sync);
      window.removeEventListener("orbit-profile-updated", refresh);
    };
  }, [client]);
  const onAuth = pathname === "/entrar" || authMode === "unauthenticated";
  async function chooseStartup(autostart: boolean) {
    setStartupPending(true);
    setStartupError("");
    try {
      await api.setSettings({ autostart });
      await client.invalidateQueries({ queryKey: ["settings"] });
      setStartupDismissed(true);
    } catch {
      setStartupError("Não foi possível alterar a inicialização com o Windows.");
    } finally {
      setStartupPending(false);
    }
  }
  useEffect(() => {
    if (!isTauri()) return;
    void invoke("set_discord_screen", { path: pathname }).catch(() => {});
  }, [pathname]);
  useLayoutEffect(() => {
    document.body.classList.toggle(
      "over",
      !onAuth &&
        (pathname === "/" ||
          pathname.startsWith("/jogo/") ||
          pathname === "/perfil"),
    );
    document.body.classList.remove("scrolled");
    document.querySelector(".app-window")?.scrollTo(0, 0);
  }, [pathname, onAuth]);
  useEffect(() => {
    const scroller = document.querySelector(".app-window");
    if (!scroller) return;
    function onScroll() {
      document.body.classList.toggle("scrolled", scroller!.scrollTop > 12);
    }
    onScroll();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [onAuth]);
  useEffect(() => {
    if (!isTauri()) return;
    const events = [
      "unlock",
      "library-changed",
      "game-started",
      "game-ended",
    ].map((name) =>
      listen(name, () => {
        void client.invalidateQueries();
      }),
    );
    const syncListener = listen<api.SyncProgress>("sync-progress", (e) => {
      const running = e.payload.phase === "idle" ? null : e.payload;
      setSyncBar(running);
      // Configurações começa daqui quando abre no meio de uma sincronização.
      client.setQueryData(["sync-progress"], running);
      if (e.payload.phase === "idle") {
        void client.invalidateQueries();
      }
    });
    return () => {
      events.forEach((p) => void p.then((off) => off()));
      void syncListener.then((off) => off());
    };
  }, [client]);
  const cloudBanner = cloudError ? (
    <div className="global-sync" role="alert">
      <span>{cloudError}</span>
    </div>
  ) : null;
  const winClass =
    "app-window" +
    (windowPhase === "enter"
      ? " win-entering"
      : windowPhase === "exit"
        ? " win-exiting"
        : "");
  const closeDialog = closeNotice && (
    <SkyDialog small labelledBy="tray-notice-title" onClose={() => setCloseNotice(false)}>
      {(cancel) => (
        <div className="confirm">
          <h2 id="tray-notice-title">O Orbit continua em segundo plano</h2>
          <p>Ao fechar a janela, o Orbit fica na bandeja do Windows, perto do relógio. Clique no ícone para abrir de novo ou escolha Sair pelo menu do ícone.</p>
          <div className="confirm-foot">
            <Button onClick={cancel} data-autofocus>Cancelar</Button>
            <Button variant="accent" onClick={() => {
              localStorage.setItem("orbit.trayNotice", "1");
              setCloseNotice(false);
              window.dispatchEvent(new Event("orbit-request-close"));
            }}>Fechar janela</Button>
          </div>
        </div>
      )}
    </SkyDialog>
  );
  const startupDialog = isTauri() && settings?.autostartChosen === false &&
    !startupDismissed && !closeNotice && (
      <SkyDialog small labelledBy="startup-title" busy={startupPending} onClose={() => setStartupDismissed(true)}>
        <div className="confirm">
          <h2 id="startup-title">Abrir o Orbit junto com o Windows?</h2>
          <p>Se ativar, o Orbit começa na bandeja para acompanhar suas sessões. Você pode mudar essa escolha em Configurações › Aparência.</p>
          {startupError && <p className="so-err" role="alert">{startupError}</p>}
          <div className="confirm-foot">
            <Button data-autofocus disabled={startupPending} onClick={() => void chooseStartup(false)}>Não iniciar</Button>
            <Button variant="accent" disabled={startupPending} onClick={() => void chooseStartup(true)}>Iniciar com o Windows</Button>
          </div>
        </div>
      </SkyDialog>
    );
  if (onAuth) {
    return (
      <>
        <div className={winClass}>
          {cloudBanner}
          <div className="page-enter" key="auth">
            <Auth />
          </div>
        </div>
        <OrbitSplash phase={windowPhase} />
        {closeDialog}
        {startupDialog}
      </>
    );
  }
  const syncPct =
    syncBar && syncBar.total > 0
      ? Math.min(100, Math.round((syncBar.done / syncBar.total) * 100))
      : undefined;
  return (
    <>
      <div className={winClass}>
        <TopBar />
        {pathname !== "/atualizacoes" && !update.isError && update.data?.status === "available" && (
          <div className="global-sync update-banner" role="status">
            <span>Orbit {update.data.version} disponível.</span>
            <Link to="/atualizacoes">Ver atualização</Link>
          </div>
        )}
        {cloudBanner}
        {/* Configurações mostra o próprio andamento, com detalhes. */}
        {syncBar && syncBar.phase !== "idle" && pathname !== "/configuracoes" && (
          <div className="global-sync" role="status">
            <span>{SYNC_TEXT[syncBar.phase]}</span>
            <div className="sync-track">
              <b
                className={syncPct === undefined ? "indeterminate" : ""}
                style={
                  syncPct !== undefined ? { width: syncPct + "%" } : undefined
                }
              />
            </div>
          </div>
        )}
        <div className="page-enter" key={pathname}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/biblioteca" element={<Library />} />
            <Route path="/jogo/:id" element={<GameDetail />} />
            <Route path="/conquistas" element={<Achievements />} />
            <Route path="/perfil" element={<Profile />} />
            <Route path="/configuracoes" element={<Settings />} />
            <Route path="/atualizacoes" element={<Updates />} />
            <Route path="/entrar" element={<Auth />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
        <Footer />
      </div>
      <OrbitSplash phase={windowPhase} />
      {closeDialog}
      {startupDialog}
    </>
  );
}
export default function App() {
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <HashRouter>
          <Shell />
        </HashRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
