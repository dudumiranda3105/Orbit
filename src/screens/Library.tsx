import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { SquaresFour, GridNine } from "../components/OrbitActionIcons";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { CaretDown, Check, Clock, ClockCounterClockwise, MagnifyingGlass, Plus, SortAscending, SortDescending, Trophy, UsersThree, X } from "../components/OrbitActionIcons";
import {
  listGames,
  updateGame,
  type FamilyOwner,
  type GameFilter,
  type SourceKind,
} from "../lib/api";
import { media } from "../lib/media";
import { Cover } from "../components/Cover";
import { SourceIcon } from "../components/SourceIcon";
import { Toggle } from "../components/Toggle";
import { Tabs } from "../components/Tabs";
import { AddGameDialog } from "./AddGameDialog";
import { formatCount } from "../lib/format";

function FamilyChipAvatar({ avatar, name }: { avatar: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  return avatar && !failed ? (
    <img src={media(avatar)} alt="" onError={() => setFailed(true)} />
  ) : (
    <span className="family-chip-fallback" aria-hidden="true">
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}
const labels = {
  all: "Todos",
  steam: "Steam",
  emu: "Emulador",
  folder: "Sem loja",
};
type Tab = keyof typeof labels;
const options = (Object.keys(labels) as Tab[]).map((value) => ({
  value,
  label: (
    <>
      {value !== "all" && <SourceIcon kind={value} size={20} />}
      {labels[value]}
    </>
  ),
}));

const sortOptions = [
  { value: "recent", label: "Recentes", icon: ClockCounterClockwise },
  { value: "name", label: "Nome", icon: SortAscending },
  { value: "hours", label: "Horas", icon: Clock },
  { value: "completion", label: "Conclusão", icon: Trophy },
] as const;

function SortControl({
  value,
  onChange,
}: {
  value: GameFilter["sort"];
  onChange: (value: GameFilter["sort"]) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  const label = sortOptions.find((option) => option.value === value)?.label;
  return (
    <div className="sp sort-control" ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          dismiss();
          return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        if (!open) return setOpen(true);
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
        const index = items.findIndex((item) => item === document.activeElement);
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = (index + step + items.length) % items.length;
        items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : next]?.focus();
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="sort-control__trigger"
        aria-label="Ordenação"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <SortDescending size={18} aria-hidden="true" />
        <span>{label}</span>
        <CaretDown size={14} weight="bold" aria-hidden="true" />
      </button>
      {open && (
        <div className="sort-control__menu" role="menu" aria-label="Ordenação">
          {sortOptions.map((option) => (
            <button
              type="button"
              key={option.value}
              role="menuitemradio"
              tabIndex={-1}
              aria-checked={option.value === value}
              className={
                "sort-control__option" +
                (option.value === value ? " on" : "")
              }
              onClick={() => {
                onChange(option.value);
                dismiss();
              }}
            >
              <option.icon size={18} aria-hidden="true" />
              {option.label}
              {option.value === value && <Check size={16} weight="bold" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
type ProgressFilter =
  | "all"
  | "never"
  | "in_progress"
  | "complete"
  | "with_ach";

const progressFilterOptions: { value: ProgressFilter; label: string }[] = [
  { value: "all", label: "Qualquer" },
  { value: "never", label: "Nunca jogados" },
  { value: "in_progress", label: "Em andamento" },
  { value: "complete", label: "Órbita fechada" },
  { value: "with_ach", label: "Com conquistas" },
];

const INITIAL_BATCH = 60;
const BATCH_STEP = 60;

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
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ["library", filter],
    queryFn: () => listGames(filter),
    refetchOnMount: "always",
  });
  const familyMembers = useMemo(() => {
    const map = new Map<string, FamilyOwner>();
    for (const g of data ?? []) {
      for (const o of g.sharedBy ?? []) {
        if (!map.has(o.steamId)) map.set(o.steamId, o);
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.name.localeCompare(b.name, "pt-BR"),
    );
  }, [data]);
  const visibleGames = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return (data ?? []).filter((g) => {
      if (q && !g.name.toLowerCase().includes(q)) {
        return false;
      }
      if (ownerFilter && !(g.sharedBy ?? []).some((o) => o.steamId === ownerFilter)) {
        return false;
      }
      if (progressFilter === "never") return g.minutes === 0 && !g.lastPlayed;
      if (progressFilter === "in_progress") return g.minutes > 0 && !g.complete;
      if (progressFilter === "complete") return g.total > 0 && (g.complete || g.unlocked >= g.total);
      if (progressFilter === "with_ach") return g.total > 0;
      return true;
    });
  }, [data, ownerFilter, progressFilter, deferredQuery]);
  useEffect(() => {
    setVisibleCount(INITIAL_BATCH);
  }, [tab, steamOrigin, installedOnly, includeHidden, sort, progressFilter, ownerFilter, deferredQuery]);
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
  const hasFilters =
    tab !== "all" ||
    Boolean(steamOrigin) ||
    installedOnly ||
    includeHidden ||
    progressFilter !== "all" ||
    Boolean(ownerFilter) ||
    Boolean(query.trim());
  function clearFilters() {
    setTab("all");
    setSteamOrigin(undefined);
    installed(false);
    hidden(false);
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
  const restore = useMutation({
    mutationFn: (id: number) => updateGame(id, { hidden: false }),
    onSuccess: refresh,
  });
  function close() {
    change({}, { replace: true });
  }
  return (
    <main className="wrap" id="biblioteca" data-density={compact ? "compact" : "regular"}>
      <div className="title lib-head">
        <div className="lib-head-left">
          <h1>Biblioteca</h1>
          {data && (
            <span className="lib-count">
              {formatCount(visibleGames.length)}{" "}
              {visibleGames.length === 1 ? "jogo" : "jogos"}
            </span>
          )}
        </div>
        <div className="lib-head-right">
          {hasFilters && (
            <button
              type="button"
              className="btn soft sm"
              onClick={clearFilters}
            >
              <X size={15} />
              Limpar filtros
            </button>
          )}
          <button
            className="btn acc sm"
            onClick={() => change({ adicionar: "1" })}
          >
            <Plus />
            Adicionar jogo
          </button>
        </div>
      </div>

      <section className="lib-controls" aria-label="Filtros da biblioteca">
        <div className="lib-row lib-row-main">
          <Tabs options={options} value={tab} onChange={setTab} />
          <div className="lib-row-tools">
            <label className="lib-search">
              <MagnifyingGlass size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label="Filtrar jogos por nome"
                placeholder="Filtrar por nome…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <SortControl value={sort} onChange={order} />
            <div className="library-density" role="group" aria-label="Tamanho das capas">
              {[SquaresFour, GridNine].map((Icon, index) => {
                const small = index === 1;
                const label = small ? "Grade compacta" : "Capas grandes";
                return (
                  <button key={label} type="button" aria-label={label} title={label}
                    aria-pressed={compact === small} onClick={() => {
                      setCompact(small);
                      localStorage.setItem("orbit.library.density", small ? "compact" : "regular");
                    }}>
                    <Icon size={18} weight="fill" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="lib-row lib-row-filters">
          <div className="tabs" role="group" aria-label="Filtrar por progresso">
            {progressFilterOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={progressFilter === opt.value}
                className={"tab" + (progressFilter === opt.value ? " on" : "")}
                onClick={() => setProgressFilter(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="lib-toggles">
            <Toggle
              label="Só instalados"
              checked={installedOnly}
              onChange={installed}
            />
            <Toggle
              label="Mostrar escondidos"
              checked={includeHidden}
              onChange={hidden}
            />
          </div>
        </div>

        {tab === "steam" && (
          <div className="lib-row lib-row-steam">
            <span className="lib-row-label">Origem</span>
            <div className="tabs">
              {[
                ["all", "Toda a Steam"],
                ["own", "Minha conta"],
                ["family", "Família"],
                ["history", "Histórico local"],
              ].map(([value, label]) => (
                <button
                  key={value}
                  aria-pressed={
                    (value === "all" ? undefined : value) === steamOrigin
                  }
                  className={
                    "tab" +
                    ((value === "all" ? undefined : value) === steamOrigin
                      ? " on"
                      : "")
                  }
                  onClick={() =>
                    setSteamOrigin(
                      value === "all"
                        ? undefined
                        : (value as GameFilter["steamOrigin"]),
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {familyMembers.length > 0 && (
          <div className="lib-row lib-row-family">
            <span className="lib-row-label">
              <UsersThree size={15} />
              Família
            </span>
            <div className="family-filter" role="group" aria-label="Filtrar por membro da família">
              {familyMembers.map((m) => {
                const active = ownerFilter === m.steamId;
                return (
                  <button
                    key={m.steamId}
                    type="button"
                    aria-pressed={active}
                    title={active ? `Remover filtro de ${m.name}` : `Jogos de ${m.name}`}
                    className={"family-chip" + (active ? " on" : "")}
                    onClick={() => setOwnerFilter(active ? null : m.steamId)}
                  >
                    <FamilyChipAvatar key={m.avatar} avatar={m.avatar} name={m.name} />
                    <span>{m.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>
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
      ) : visibleGames.length ? (
        <>
          <div className="grid">
            {renderedGames.map((g) => (
              <div key={g.id} className="lib-card-slot">
                <Cover
                  game={g}
                  onChange={refresh}
                  onSelectOwner={handleSelectOwner}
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
          {hasMore && (
            <div className="lib-more" ref={sentinelRef}>
              <button
                type="button"
                className="btn soft sm"
                onClick={() =>
                  setVisibleCount((cur) =>
                    Math.min(cur + BATCH_STEP, visibleGames.length),
                  )
                }
              >
                Mostrar mais ({formatCount(visibleGames.length - visibleCount)}{" "}
                restantes)
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="no-results">
          <h2>
            {!hasFilters
              ? "Sua biblioteca está vazia"
              : "Nenhum jogo com esses filtros"}
          </h2>
          <button
            className="btn soft"
            onClick={() => {
              if (hasFilters) {
                clearFilters();
              } else change({ adicionar: "1" });
            }}
          >
            {hasFilters ? "Limpar filtros" : "Escolher executável"}
          </button>
        </div>
      )}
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
