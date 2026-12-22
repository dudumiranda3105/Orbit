import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import {
  HashRouter,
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
import { getCurrentWindow } from "@tauri-apps/api/window";
import * as api from "./lib/api";
import { applyAccentVars, DEFAULT_ACCENT } from "./lib/accent";
import {
  ensureFreshSession,
  refreshBackoffSeconds,
  getAuthMode,
  getStoredSession,
  syncOrbitAvatarToDiscord,
  type AuthMode,
} from "./lib/supabase";
import { TopBar } from "./components/TopBar";
import { Footer } from "./components/Footer";
import { OrbitSplash, type WindowTransitionPhase } from "./components/OrbitSplash";
import { Home } from "./screens/Home";
import { Library } from "./screens/Library";
import { GameDetail } from "./screens/GameDetail";
import { Achievements } from "./screens/Achievements";
import { Profile } from "./screens/Profile";
import { Settings } from "./screens/Settings";
import { Auth } from "./screens/Auth";

const SYNC_TEXT: Record<api.SyncProgress["phase"], string> = {
  stores: "Procurando jogos instalados…",
  folders: "Verificando pastas de jogos…",
  steam: "Sincronizando Steam…",
  idle: "",
};

const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 30000, refetchOnWindowFocus: false },
  },
});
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
    const root = document.documentElement;
    const system = matchMedia("(prefers-color-scheme: light)");
    function apply() {
      const resolvedTheme: "light" | "dark" =
        data?.theme === "system"
          ? system.matches
            ? "light"
            : "dark"
          : data?.theme === "light"
            ? "light"
            : "dark";
      root.dataset.theme = resolvedTheme;
      applyAccentVars(root, data?.accent || DEFAULT_ACCENT, resolvedTheme);
    }
    apply();
    system.addEventListener("change", apply);
    const refresh = () => void refetch();
    window.addEventListener("orbit-settings", refresh);
    return () => {
      system.removeEventListener("change", apply);
      window.removeEventListener("orbit-settings", refresh);
    };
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
  const [authMode, setAuthMode] = useState<AuthMode>(() => getAuthMode());
  const [syncBar, setSyncBar] = useState<api.SyncProgress | null>(null);
  const [cloudError, setCloudError] = useState("");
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
    const onRequestClose = () => {
      if (closing) return;
      if (prefersReducedMotion()) {
        void getCurrentWindow().close();
        return;
      }
      closing = true;
      clearTimeout(enterTimer);
      clearTimeout(exitTimer);
      setWindowPhase("exit");
      exitTimer = setTimeout(() => {
        void getCurrentWindow()
          .close()
          .finally(() => {
            closing = false;
            setWindowPhase("idle");
          });
      }, 920);
    };
    const revealUnlisten = listen("orbit-reveal", playEnter);
    window.addEventListener("orbit-request-close", onRequestClose);
    return () => {
      clearTimeout(enterTimer);
      clearTimeout(exitTimer);
      window.removeEventListener("orbit-request-close", onRequestClose);
      void revealUnlisten.then((off) => off());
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
      setSyncBar(e.payload.phase === "idle" ? null : e.payload);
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
        {cloudBanner}
        {syncBar && syncBar.phase !== "idle" && (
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
            <Route path="/entrar" element={<Auth />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
        <Footer />
      </div>
      <OrbitSplash phase={windowPhase} />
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
