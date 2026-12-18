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
import { isTauri } from "@tauri-apps/api/core";
import * as api from "./lib/api";
import { getAuthMode, type AuthMode } from "./lib/supabase";
import { TopBar } from "./components/TopBar";
import { Home } from "./screens/Home";
import { Library } from "./screens/Library";
import { GameDetail } from "./screens/GameDetail";
import { Achievements } from "./screens/Achievements";
import { Profile } from "./screens/Profile";
import { Settings } from "./screens/Settings";
import { Auth } from "./screens/Auth";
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
      root.dataset.theme =
        data?.theme === "system"
          ? system.matches
            ? "light"
            : "dark"
          : data?.theme || "dark";
      const accent = data?.accent || "#8b5cf6";
      root.style.setProperty("--accent", accent);
      root.style.setProperty(
        "--on-accent",
        ["#ffffff", "#fff", "#f2f2f2", "#10b981", "#f97316"].includes(
          accent.toLowerCase(),
        )
          ? "#111"
          : "#fff",
      );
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
function Shell() {
  const { pathname } = useLocation();
  const client = useQueryClient();
  const [authMode, setAuthMode] = useState<AuthMode>(() => getAuthMode());
  const [syncBar, setSyncBar] = useState<api.SyncProgress | null>(null);
  useEffect(() => {
    const sync = () => setAuthMode(getAuthMode());
    const refresh = () => void client.invalidateQueries();
    window.addEventListener("orbit-auth", sync);
    window.addEventListener("orbit-profile-updated", refresh);
    return () => {
      window.removeEventListener("orbit-auth", sync);
      window.removeEventListener("orbit-profile-updated", refresh);
    };
  }, [client]);
  const onAuth = pathname === "/entrar" || authMode === "unauthenticated";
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
  if (onAuth) {
    return (
      <div className="app-window">
        <div className="page-enter" key="auth">
          <Auth />
        </div>
      </div>
    );
  }
  const syncPct =
    syncBar && syncBar.total > 0
      ? Math.min(100, Math.round((syncBar.done / syncBar.total) * 100))
      : undefined;
  return (
    <div className="app-window">
      <TopBar />
      {syncBar && syncBar.phase !== "idle" && (
        <div className="global-sync" role="status">
          <span>Sincronizando Steam…</span>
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
    </div>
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
