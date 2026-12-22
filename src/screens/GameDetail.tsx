import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowSquareOut,
  Check,
  DotsThree,
  Eye,
  EyeSlash,
  FileCode,
  FolderOpen,
  ImageSquare,
  MagnifyingGlass,
  PencilSimple,
  SortDescending,
  SplitHorizontal,
  Star,
  Trophy,
} from "../components/OrbitActionIcons";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  getGame,
  openGameFolder,
  pickImage,
  splitSource,
  updateGame,
  type AchievementView,
  type GamePatch,
} from "../lib/api";
import {
  formatHours,
  formatPct,
  formatShortDate,
  relativeDay,
  sourceLabel,
} from "../lib/format";
import { AchievementRow } from "../components/AchievementRow";
import { CustomSelect } from "../components/CustomSelect";
import { SharedByAvatars } from "../components/SharedByAvatars";
import { SourceIcon } from "../components/SourceIcon";
import { Tabs } from "../components/Tabs";
import { Banner } from "./Home";

type AchFilter = "all" | "unlocked" | "locked";
type AchSort = "recent" | "rarity" | "name";

const filterOptions: { value: AchFilter; label: string }[] = [
  { value: "all", label: "Todas" },
  { value: "unlocked", label: "Desbloqueadas" },
  { value: "locked", label: "Bloqueadas" },
];

function sortAchievements(list: AchievementView[], sort: AchSort) {
  const copy = [...list];
  if (sort === "name") {
    return copy.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }
  if (sort === "rarity") {
    return copy.sort((a, b) => {
      const pa = a.globalPct ?? 101;
      const pb = b.globalPct ?? 101;
      return pa - pb || a.name.localeCompare(b.name, "pt-BR");
    });
  }
  return copy.sort((a, b) => {
    const ua = a.unlockedAt !== null ? 1 : 0;
    const ub = b.unlockedAt !== null ? 1 : 0;
    if (ua !== ub) return ub - ua;
    if (a.unlockedAt !== null && b.unlockedAt !== null) {
      return b.unlockedAt - a.unlockedAt;
    }
    return (b.globalPct ?? -1) - (a.globalPct ?? -1);
  });
}

/** Encurta o caminho no meio, mantendo o disco e as duas últimas pastas. */
export function shortPath(p: string) {
  const parts = p.split(/[\\/]/).filter(Boolean);
  if (p.length <= 32 || parts.length < 4) return p;
  const separator = p.match(/[\\/]/)?.[0] ?? "\\";
  const root = p.match(/^[\\/]{1,2}/)?.[0] ?? "";
  return root + [parts[0], "…", ...parts.slice(-2)].join(separator);
}
export function GameDetail() {
  const id = Number(useParams().id);
  const client = useQueryClient();
  const [tab, setTab] = useState<AchFilter>("all");
  const [sort, setSort] = useState<AchSort>("recent");
  const [achQuery, setAchQuery] = useState("");
  const [hideSpoilers, setHideSpoilers] = useState(
    () => localStorage.getItem("orbit.achievements.hideSpoilers") === "1",
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [actionError, setActionError] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  const { data: g, error, refetch } = useQuery({
    queryKey: ["game", id],
    queryFn: () => getGame(id),
    enabled: Number.isFinite(id),
  });

  useEffect(() => {
    if (!menuOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMenuOpen(false);
        setRenaming(false);
      }
    }
    function onClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setRenaming(false);
      }
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [menuOpen]);

  const refresh = () => client.invalidateQueries();

  const patchMut = useMutation({
    mutationFn: (patch: GamePatch) => updateGame(id, patch),
    onSuccess: () => {
      setActionError("");
      void refresh();
    },
    onError: (e) => setActionError(String(e)),
  });

  const splitMut = useMutation({
    mutationFn: (sourceId: number) => splitSource(sourceId),
    onSuccess: () => {
      setActionError("");
      void refresh();
    },
    onError: (e) => setActionError(String(e)),
  });

  const visible = useMemo(() => {
    if (!g) return [];
    const q = achQuery.trim().toLowerCase();
    const filtered = g.achievements.filter((a) => {
      const okTab =
        tab === "unlocked"
          ? a.unlockedAt !== null
          : tab === "locked"
            ? a.unlockedAt === null
            : true;
      if (!okTab) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q)
      );
    });
    return sortAchievements(filtered, sort);
  }, [g, tab, sort, achQuery]);

  if (error) {
    return (
      <main className="empty-page">
        <p role="alert">{String(error)}</p>
        <button className="btn soft" onClick={() => refetch()}>
          Tentar de novo
        </button>
      </main>
    );
  }
  if (!g) return <main className="empty-page">Carregando jogo…</main>;

  const pct = g.total > 0 ? Math.round((g.unlocked / g.total) * 100) : 0;

  async function changeCover() {
    setActionError("");
    try {
      const cover = await pickImage("cover", g!.id);
      if (cover) patchMut.mutate({ cover });
    } catch (e) {
      setActionError(String(e));
    }
  }

  async function changeExe() {
    setActionError("");
    try {
      const file = await open({
        multiple: false,
        filters: [{ name: "Executável", extensions: ["exe"] }],
      });
      if (typeof file === "string" && file) {
        patchMut.mutate({ exePath: file });
      }
    } catch (e) {
      setActionError(String(e));
    }
  }

  const menu = (
    <div className="gmenu-wrap" ref={menuRef}>
      <button
        type="button"
        className="btn glass icon-only"
        aria-label="Opções do jogo"
        aria-expanded={menuOpen}
        onClick={() => {
          setMenuOpen((v) => !v);
          setRenaming(false);
        }}
      >
        <DotsThree size={22} weight="bold" />
      </button>
      {menuOpen && (
        <div className="gmenu" role="menu">
          <button
            type="button"
            className="gmenu-item"
            onClick={() => patchMut.mutate({ finished: !g.finished })}
          >
            <Check weight={g.finished ? "bold" : "regular"} />
            {g.finished ? "Desmarcar finalizado" : "Marcar como finalizado"}
          </button>

          <div className="gmenu-row">
            <span>Nota</span>
            <div className="gmenu-pills">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={n === 1 ? "1 estrela" : `${n} estrelas`}
                  aria-pressed={g.rating === n}
                  className={"star-btn" + (g.rating && n <= g.rating ? " on" : "")}
                  onClick={() =>
                    patchMut.mutate({ rating: g.rating === n ? null : n })
                  }
                >
                  <Star
                    size={16}
                    weight={g.rating && n <= g.rating ? "fill" : "regular"}
                  />
                </button>
              ))}
            </div>
          </div>

          <div className="gmenu-row">
            <span>Favorito</span>
            <div className="gmenu-pills">
              {[1, 2, 3, 4, 5].map((rank) => (
                <button
                  key={rank}
                  type="button"
                  aria-label={`Favorito ${rank}`}
                  aria-pressed={g.favoriteRank === rank}
                  className={
                    "rank-btn" + (g.favoriteRank === rank ? " on" : "")
                  }
                  onClick={() =>
                    patchMut.mutate({
                      favoriteRank: g.favoriteRank === rank ? null : rank,
                    })
                  }
                >
                  {rank}
                </button>
              ))}
            </div>
          </div>

          <div className="gmenu-sep" />

          <button type="button" className="gmenu-item" onClick={changeCover}>
            <ImageSquare />
            Trocar capa
          </button>
          <button type="button" className="gmenu-item" onClick={changeExe}>
            <FileCode />
            Trocar executável
          </button>

          {renaming ? (
            <form
              className="gmenu-rename"
              onSubmit={(e) => {
                e.preventDefault();
                const next = draftName.trim();
                if (next && next !== g.name) {
                  patchMut.mutate({ name: next });
                }
                setRenaming(false);
              }}
            >
              <input
                aria-label="Novo nome do jogo"
                autoFocus
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
              />
              <button type="submit" className="btn acc sm">
                Salvar
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="gmenu-item"
              onClick={() => {
                setDraftName(g.name);
                setRenaming(true);
              }}
            >
              <PencilSimple />
              Renomear
            </button>
          )}

          <button
            type="button"
            className="gmenu-item"
            onClick={() => patchMut.mutate({ hidden: !g.hidden })}
          >
            {g.hidden ? <Eye /> : <EyeSlash />}
            {g.hidden ? "Mostrar na biblioteca" : "Esconder"}
          </button>

          {g.sourceList.length > 1 && (
            <>
              <div className="gmenu-sep" />
              <div className="gmenu-sub">Origens juntadas</div>
              {g.sourceList.map((src) => (
                <div key={src.id} className="gmenu-src">
                  <span>
                    <SourceIcon kind={src.kind} />
                    {sourceLabel(src.kind)}
                  </span>
                  <button
                    type="button"
                    className="btn soft sm"
                    disabled={splitMut.isPending}
                    onClick={() => splitMut.mutate(src.id)}
                  >
                    <SplitHorizontal size={14} />
                    Separar
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );

  return (
    <main id="jogo">
      <Banner game={g} key={g.id} detail extra={menu} />
      <section className="wrap" style={{ paddingTop: 24 }}>
        {actionError && <p role="alert">{actionError}</p>}
        <div className="side2">
          <div>
            {g.epicNotice ? (
              <div className="card notice">
                Conquistas da Epic ainda não são lidas
              </div>
            ) : (
              <>
                <div className="achievement-heading">
                  <h2><Trophy size={23} weight="duotone" />Conquistas</h2>
                  {g.total > 0 && <span>{pct}% completo</span>}
                </div>
                {g.total > 0 && (
                  <div className="prog">
                    <div className="bar" role="progressbar" aria-label="Conquistas desbloqueadas"
                      aria-valuenow={g.unlocked} aria-valuemin={0} aria-valuemax={g.total}>
                      <b style={{ width: pct + "%" }} />
                    </div>
                  </div>
                )}
                <div className="toolbar ach-toolbar" style={{ marginTop: 0 }}>
                  <Tabs options={filterOptions} value={tab} onChange={setTab} />
                  <label className="ach-search">
                    <MagnifyingGlass size={16} aria-hidden="true" />
                    <input
                      type="search"
                      aria-label="Buscar conquistas"
                      placeholder="Buscar conquista…"
                      value={achQuery}
                      onChange={(e) => setAchQuery(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className={"pill spoiler-toggle" + (hideSpoilers ? " on" : "")}
                    aria-pressed={hideSpoilers}
                    title="Ocultar descrições de conquistas bloqueadas"
                    onClick={() => {
                      const next = !hideSpoilers;
                      setHideSpoilers(next);
                      localStorage.setItem(
                        "orbit.achievements.hideSpoilers",
                        next ? "1" : "0",
                      );
                    }}
                  >
                    {hideSpoilers ? <EyeSlash size={16} /> : <Eye size={16} />}
                    Anti-spoiler
                  </button>
                  <CustomSelect
                    ariaLabel="Ordenar conquistas"
                    value={sort}
                    prefixIcon={<SortDescending size={16} aria-hidden="true" />}
                    options={[
                      { value: "recent", label: "Mais recentes primeiro" },
                      { value: "rarity", label: "Mais raras primeiro" },
                      { value: "name", label: "Nome" },
                    ]}
                    onChange={(v) => setSort(v)}
                  />
                </div>
                {visible.length ? (
                  <div id="gameAch">
                    {visible.map((a) => (
                      <AchievementRow
                        key={a.id}
                        ach={a}
                        showGame={false}
                        hideLockedDescription={hideSpoilers}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="empty-list">
                    {g.achievements.length
                      ? "Nenhuma conquista nesta aba."
                      : "Nenhuma conquista encontrada."}
                  </p>
                )}
              </>
            )}
          </div>

          <aside className="card facts">
            <h3>Sobre</h3>
            <div>
              <span>Origem</span>
              <b className="fact-sources">
                {g.sources.map((kind) => (
                  <span key={kind} className="fact-src">
                    <SourceIcon kind={kind} />
                    {sourceLabel(kind)}
                  </span>
                ))}
              </b>
            </div>
            {g.sharedBy && g.sharedBy.length > 0 && (
              <div>
                <span>Compartilhado por</span>
                <b className="fact-shared">
                  <SharedByAvatars owners={g.sharedBy} />
                </b>
              </div>
            )}
            <div>
              <span>Última vez</span>
              <b>{g.lastPlayed ? relativeDay(g.lastPlayed) : "Nunca jogado"}</b>
            </div>
            {g.lastSession && (
              <div>
                <span>Última sessão</span>
                <b>
                  {formatHours(g.lastSession.minutes)} ·{" "}
                  {g.lastSession.unlocks === 0
                    ? "nenhuma conquista"
                    : g.lastSession.unlocks === 1
                      ? "1 conquista"
                      : `${g.lastSession.unlocks} conquistas`}
                </b>
              </div>
            )}
            <div>
              <span>Primeira vez</span>
              <b>
                {g.firstPlayed
                  ? formatShortDate(g.firstPlayed)
                  : "Não registrada"}
              </b>
            </div>
            <div>
              <span>Conquista mais rara</span>
              <b>
                {g.rarest
                  ? g.rarest.globalPct !== null
                    ? `${g.rarest.name} (${formatPct(g.rarest.globalPct)})`
                    : g.rarest.name
                  : "Nenhuma"}
              </b>
            </div>
            <div>
              <span>Pasta</span>
              <b className="fact-path" title={g.folder ?? undefined}>
                {g.folder ? shortPath(g.folder) : "Não definida"}
              </b>
            </div>
            {g.finished && (
              <div>
                <span>Status</span>
                <b>Finalizado</b>
              </div>
            )}
            {g.rating !== null && (
              <div>
                <span>Nota</span>
                <b className="stars" aria-label={`${g.rating} de 5 estrelas`}>
                  {"★".repeat(g.rating)}
                </b>
              </div>
            )}
            {g.favoriteRank !== null && (
              <div>
                <span>Favorito</span>
                <b>#{g.favoriteRank}</b>
              </div>
            )}
            {(g.folder || g.steamAppid) && (
              <div className="fact-shortcuts">
                {g.folder && (
                  <button
                    type="button"
                    className="btn soft sm"
                    onClick={() => {
                      openGameFolder(g.id).catch((e) => setActionError(String(e)));
                    }}
                  >
                    <FolderOpen size={15} />
                    Abrir pasta
                  </button>
                )}
                {g.steamAppid && (
                  <>
                    <button
                      type="button"
                      className="btn soft sm"
                      onClick={() => {
                        void openUrl(
                          `https://store.steampowered.com/app/${g.steamAppid}`,
                        ).catch((e) => setActionError(String(e)));
                      }}
                    >
                      <ArrowSquareOut size={15} />
                      Página na Steam
                    </button>
                    <button
                      type="button"
                      className="btn soft sm"
                      onClick={() => {
                        void openUrl(
                          `https://steamcommunity.com/app/${g.steamAppid}/guides/`,
                        ).catch((e) => setActionError(String(e)));
                      }}
                    >
                      <ArrowSquareOut size={15} />
                      Guias
                    </button>
                  </>
                )}
              </div>
            )}
          </aside>
        </div>
      </section>
    </main>
  );
}
