import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Plus, X, Button } from "../../ui";
import {
  keepPreviousData,
  useQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  accountStatus,
  getSettings,
  listGames,
  updateGame,
  type FamilyOwner,
  type GameCard,
  type GameFilter,
  type SourceKind,
} from "../../lib/services/api";
import { Cover } from "../../components/games/Cover";
import { mergeMembers } from "../../components/library/familyOrbit";
import { FamilySystem } from "../../components/library/FamilySystem";
import { LibraryCount } from "../../components/library/LibraryCount";
import {
  LibraryFilters,
  type ProgressFilter,
  type Tab,
} from "../../components/library/LibraryFilters";
import { useGridFlip } from "../../lib/hooks/useGridFlip";
import { AddGameDialog } from "../games/AddGameDialog";
import { formatCount } from "../../lib/utils/format";

const INITIAL_BATCH = 60;
const BATCH_STEP = 60;

/** Critério de cada fase do progresso, usado na grade e nas contagens. */
function matchesProgress(g: GameCard, progress: ProgressFilter) {
  if (progress === "never") return g.minutes === 0 && !g.lastPlayed;
  if (progress === "in_progress") return (g.minutes > 0 || Boolean(g.lastPlayed)) && !g.complete;
  if (progress === "complete") return g.total > 0 && (g.complete || g.unlocked >= g.total);
  return true;
}

export function Library() {
  const [compact, setCompact] = useState(() => localStorage.getItem("orbit.library.density") === "compact");
  const [tab, setTab] = useState<Tab>("all"),
    [steamOrigin, setSteamOrigin] = useState<
      GameFilter["steamOrigin"] | undefined
    >(undefined),
    [progressFilter, setProgressFilter] = useState<ProgressFilter>("all"),
    [ownerFilter, setOwnerFilter] = useState<string | null>(null),
    [query, setQuery] = useState(""),
    [installedOnly, installed] = useState(false),
    [includeHidden, hidden] = useState(false),
    [withAchievements, setWithAchievements] = useState(false),
    [sort, order] = useState<GameFilter["sort"]>("recent"),
    [visibleCount, setVisibleCount] = useState(INITIAL_BATCH);
  const deferredQuery = useDeferredValue(query);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [params, change] = useSearchParams();
  const client = useQueryClient();
  const filter = useMemo(
    () => ({
      source: tab === "all" ? undefined : (tab as SourceKind),
      steamOrigin: tab === "steam" ? steamOrigin : undefined,
      installedOnly,
      includeHidden,
      sort,
    }),
    [tab, steamOrigin, installedOnly, includeHidden, sort],
  );
  const { data, error, isPending, isPlaceholderData, refetch } = useQuery({
    queryKey: ["library", filter],
    queryFn: () => listGames(filter),
    refetchOnMount: "always",
    // a grade antiga fica na tela enquanto o filtro novo carrega
    placeholderData: keepPreviousData,
  });
  const { data: settings } = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const navigate = useNavigate();
  const noRetroGames = tab === "retro" && data?.length === 0;
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: accountStatus, enabled: tab === "retro" });
  const retro = accounts.data?.find((a) => a.kind === "retro");
  // quem já apareceu fica no sistema, mesmo que o filtro novo traga menos jogos
  const [seenMembers, setSeenMembers] = useState<FamilyOwner[]>([]);
  const members = useMemo(() => mergeMembers(seenMembers, data), [seenMembers, data]);
  if (members !== seenMembers) setSeenMembers(members);
  const { visibleGames, counts } = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    // todos os filtros menos o de progresso: é a base das contagens das luas
    const base = (data ?? []).filter(
      (g) =>
        (!q || g.name.toLowerCase().includes(q)) &&
        (!ownerFilter || (g.sharedBy ?? []).some((o) => o.steamId === ownerFilter)) &&
        (!withAchievements || g.total > 0),
    );
    const count = (progress: ProgressFilter) =>
      base.filter((g) => matchesProgress(g, progress)).length;
    return {
      visibleGames: base.filter((g) => matchesProgress(g, progressFilter)),
      counts: data && {
        all: base.length,
        in_progress: count("in_progress"),
        complete: count("complete"),
        never: count("never"),
      },
    };
  }, [data, ownerFilter, withAchievements, progressFilter, deferredQuery]);
  useEffect(() => {
    setVisibleCount(INITIAL_BATCH);
  }, [tab, steamOrigin, installedOnly, includeHidden, withAchievements, sort, progressFilter, ownerFilter, deferredQuery]);
  const hasMore = visibleGames.length > visibleCount;
  useEffect(() => {
    if (!hasMore || typeof IntersectionObserver === "undefined") return;
    const node = sentinelRef.current;
    if (!node) return;
    const scroller = document.querySelector(".app-window");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((cur) => Math.min(cur + BATCH_STEP, visibleGames.length));
        }
      },
      { root: scroller, rootMargin: "600px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, visibleGames.length]);
  const renderedGames = useMemo(
    () => visibleGames.slice(0, visibleCount),
    [visibleGames, visibleCount],
  );
  const gridKeys = useMemo(() => renderedGames.map((g) => g.id), [renderedGames]);
  const { gridRef, ghostRef } = useGridFlip(
    gridKeys,
    compact ? "compact" : "regular",
    visibleCount,
  );
  // o convite é para o Emulador sem nada: com outro filtro, a lista vazia é culpa do filtro
  const otherFilters =
    installedOnly ||
    includeHidden ||
    withAchievements ||
    progressFilter !== "all" ||
    Boolean(ownerFilter) ||
    Boolean(query.trim());
  const connectRetro = noRetroGames && !otherFilters && !!retro && !retro.user;
  const hasFilters =
    tab !== "all" ||
    Boolean(steamOrigin) ||
    otherFilters;
  function clearFilters() {
    setTab("all");
    setSteamOrigin(undefined);
    installed(false);
    hidden(false);
    setWithAchievements(false);
    setProgressFilter("all");
    setOwnerFilter(null);
    setQuery("");
  }
  const refresh = useCallback(() => {
    void client.invalidateQueries();
  }, [client]);
  const handleSelectOwner = useCallback((steamId: string) => {
    setOwnerFilter((cur) => (cur === steamId ? null : steamId));
  }, []);
  const chooseDensity = useCallback((small: boolean) => {
    setCompact(small);
    localStorage.setItem("orbit.library.density", small ? "compact" : "regular");
  }, []);
  const restore = useMutation({
    mutationFn: (id: number) => updateGame(id, { hidden: false }),
    onSuccess: refresh,
  });
  function close() {
    change({}, { replace: true });
  }
  return (
    <main id="biblioteca" data-density={compact ? "compact" : "regular"}>
      <div className="wrap lib-top">
        <div className="title lib-head">
          <div className="lib-head-left">
            <h1>Biblioteca</h1>
            {data && <LibraryCount value={visibleGames.length} />}
          </div>
          <div className="lib-head-right">
            {hasFilters && (
              <Button
                size="sm"
                onClick={clearFilters}
              >
                <X size={15} />
                Limpar filtros
              </Button>
            )}
            <Button
              variant="accent"
              size="sm"
              onClick={() => change({ adicionar: "1" })}
            >
              <Plus />
              Adicionar jogo
            </Button>
          </div>
        </div>
      </div>
      <div className="lib-sky">
        <FamilySystem
          members={members}
          value={ownerFilter}
          onChange={setOwnerFilter}
          count={visibleGames.length}
        />
      </div>
      <div className="wrap lib-body">
        <LibraryFilters
          tab={tab}
          onTab={setTab}
          steamOrigin={steamOrigin}
          onOrigin={setSteamOrigin}
          progress={progressFilter}
          onProgress={setProgressFilter}
          counts={counts}
          query={query}
          onQuery={setQuery}
          sort={sort}
          onSort={order}
          compact={compact}
          onCompact={chooseDensity}
          installedOnly={installedOnly}
          onInstalledOnly={installed}
          withAchievements={withAchievements}
          onWithAchievements={setWithAchievements}
          includeHidden={includeHidden}
          onIncludeHidden={hidden}
        />
        {restore.error && <p role="alert">{String(restore.error)}</p>}
        {tab === "steam" && steamOrigin === "history" && (
          <p className="family-help">
            Jogos com atividade ou conquistas nesta conta cuja licença atual a Steam ainda não confirmou.
          </p>
        )}
        {tab === "steam" && steamOrigin === "family" && (
          <p className="family-help">
            O Orbit detecta jogos pelo histórico de compartilhamento da Steam. O acesso pode ter mudado.
            A coleção <strong>Orbit Família</strong> é opcional.
          </p>
        )}
        {isPending ? (
          <p>Carregando jogos…</p>
        ) : error ? (
          <div role="alert">
            {String(error)}{" "}
            <button onClick={() => refetch()}>Tentar de novo</button>
          </div>
        ) : (
          <>
            <div>
              <div className="lib-ghosts" ref={ghostRef} />
              <div className="grid" ref={gridRef}>
                {renderedGames.map((g) => (
                  <div key={g.id} className="lib-card-slot" data-flip-key={g.id}>
                    <Cover
                      game={g}
                      onChange={refresh}
                      onSelectOwner={handleSelectOwner}
                      ownSteamId={settings?.steamId}
                    />
                    {g.hidden && (
                      <button
                        className="restore"
                        disabled={restore.isPending}
                        onClick={() => restore.mutate(g.id)}
                      >
                        Mostrar de novo
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
            {hasMore && (
              <div className="lib-more" ref={sentinelRef}>
                <Button
                  size="sm"
                  onClick={() =>
                    setVisibleCount((cur) =>
                      Math.min(cur + BATCH_STEP, visibleGames.length),
                    )
                  }
                >
                  Mostrar mais ({formatCount(visibleGames.length - visibleCount)}{" "}
                  restantes)
                </Button>
              </div>
            )}
            {!visibleGames.length && !isPlaceholderData && connectRetro && (
              <div className="no-results">
                <h2>Conecte o RetroAchievements para ver seus jogos retrô</h2>
                <Button onClick={() => navigate("/configuracoes", { state: { section: "contas" } })}>
                  Conectar
                </Button>
              </div>
            )}
            {!visibleGames.length && !isPlaceholderData && !connectRetro && !(noRetroGames && accounts.isLoading) && (
              <div className="no-results">
                <h2>
                  {!hasFilters
                    ? "Sua biblioteca está vazia"
                    : "Nenhum jogo com esses filtros"}
                </h2>
                <Button
                  onClick={() => {
                    if (hasFilters) {
                      clearFilters();
                    } else change({ adicionar: "1" });
                  }}
                >
                  {hasFilters ? "Limpar filtros" : "Escolher executável"}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      {params.has("adicionar") && (
        <AddGameDialog
          onClose={close}
          onAdded={() => {
            close();
            setTab("all");
            installed(false);
            void refresh();
          }}
        />
      )}
    </main>
  );
}
