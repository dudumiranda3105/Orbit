import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import {
  HashRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
  useParams,
  Link,
} from "react-router-dom";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
  useMutation,
} from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import * as api from "./lib/api";
import { TopBar } from "./components/TopBar";
import { AchievementRow } from "./components/AchievementRow";
import { Segmented } from "./components/Segmented";
import { Home, Banner } from "./screens/Home";
import { Library } from "./screens/Library";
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
        ["#ffffff", "#fff", "#10b981", "#f97316"].includes(accent.toLowerCase())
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
  useLayoutEffect(() => {
    document.body.classList.toggle(
      "over",
      pathname === "/" ||
        pathname.startsWith("/jogo/") ||
        pathname === "/perfil",
    );
    window.scrollTo(0, 0);
  }, [pathname]);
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
    return () => events.forEach((p) => void p.then((off) => off()));
  }, [client]);
  return (
    <>
      <TopBar />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/biblioteca" element={<Library />} />
        <Route path="/jogo/:id" element={<Game />} />
        <Route path="/conquistas" element={<Timeline />} />
        <Route path="/perfil" element={<Profile />} />
        <Route path="/configuracoes" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
function Game() {
  const id = Number(useParams().id);
  const { data, error } = useQuery({
    queryKey: ["game", id],
    queryFn: () => api.getGame(id),
  });
  return data ? (
    <main>
      <Banner game={data} key={id} detail />
      <section className="wrap">
        <h2>Conquistas</h2>
        {data.achievements.length ? (
          data.achievements.map((a) => <AchievementRow key={a.id} ach={a} />)
        ) : (
          <p>Nenhuma conquista encontrada</p>
        )}
      </section>
    </main>
  ) : (
    <main className="empty-page">
      {error ? String(error) : "Carregando jogo…"}
    </main>
  );
}
function Timeline() {
  const { data, error } = useQuery({
    queryKey: ["timeline"],
    queryFn: () => api.unlockTimeline(),
  });
  return (
    <main className="wrap">
      <div className="title">
        <h1>Conquistas</h1>
      </div>
      {error
        ? String(error)
        : data?.length === 0
          ? "Nenhuma conquista desbloqueada ainda."
          : data?.map((a) => <AchievementRow key={a.id} ach={a} />)}
    </main>
  );
}
function Profile() {
  const { data, error } = useQuery({
    queryKey: ["profile"],
    queryFn: api.getProfile,
  });
  return (
    <main className="wrap profile">
      <div className="title">
        <h1>{data?.name || "Perfil"}</h1>
      </div>
      {error
        ? String(error)
        : data && (
            <>
              <p>{data.bio}</p>
              <p>
                {data.counts.games} jogos · {data.counts.achievements}{" "}
                conquistas
              </p>
              <h2>Vitrine de troféus</h2>
              {data.trophies.map((a) => (
                <AchievementRow key={a.id} ach={a} />
              ))}
            </>
          )}
    </main>
  );
}
function Settings() {
  const { data } = useQuery({
    queryKey: ["settings"],
    queryFn: api.getSettings,
  });
  const client = useQueryClient();
  const [id, setId] = useState(""),
    [key, setKey] = useState("");
  const save = useMutation({
    mutationFn: async (action: "steam" | "folder" | "sync") => {
      if (action === "folder") {
        const path = await open({ directory: true, multiple: false });
        if (!path) return false;
        await api.addFolder("games", path);
      }
      if (action === "steam") {
        if (key) {
          await api.setSecret("steamApiKey", key);
          setKey("");
        }
        await api.setSettings({ steamId: id.trim() });
      }
      await api.syncNow();
      return true;
    },
    onSettled: () => client.invalidateQueries(),
  });
  const theme = useMutation({
    mutationFn: (theme: api.Settings["theme"]) => api.setSettings({ theme }),
  });
  return (
    <main className="wrap">
      <div className="title">
        <h1>Configurações</h1>
      </div>
      <section className="card setup">
        <h2>Aparência</h2>
        <Segmented
          value={data?.theme || "dark"}
          options={[
            { label: "Escuro", value: "dark" },
            { label: "Claro", value: "light" },
            { label: "Sistema", value: "system" },
          ]}
          onChange={(v: api.Settings["theme"]) => theme.mutate(v)}
        />
        <h2>Biblioteca</h2>
        <button
          className="btn soft"
          disabled={save.isPending}
          onClick={() => save.mutate("folder")}
        >
          Adicionar pasta de jogos
        </button>
        <h2>Steam</h2>
        <label className="field">
          Steam ID ou perfil
          <input
            placeholder={data?.steamId || "Steam ID"}
            value={id}
            onChange={(e) => setId(e.target.value)}
          />
        </label>
        <label className="field">
          Chave da API
          <input
            autoComplete="off"
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        <button
          className="btn acc"
          disabled={!id.trim() || save.isPending}
          onClick={() => save.mutate("steam")}
        >
          Conectar Steam
        </button>
        <button
          className="btn soft"
          disabled={save.isPending}
          onClick={() => save.mutate("sync")}
        >
          Sincronizar agora
        </button>
        {save.isPending && <p role="status">Sincronizando…</p>}
        {(save.error || theme.error) && (
          <p role="alert">{String(save.error || theme.error)}</p>
        )}
        {save.data && <Link to="/biblioteca">Ver biblioteca</Link>}
      </section>
    </main>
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
