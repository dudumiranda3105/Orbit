import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Cpu,
  CrownSimple,
  DesktopTower,
  DownloadSimple,
  GameController,
  GraphicsCard,
  HardDrives,
  Headphones,
  Keyboard,
  Memory,
  Monitor,
  Mouse,
  PencilSimple,
  Play,
  Plus,
  SignOut,
  Trophy,
} from "../components/OrbitActionIcons";
import { signOut } from "../lib/supabase";
import {
  getGame,
  getProfile,
  getStats,
  installGame,
  launchGame,
  listGames,
  recentSessions,
  unlockTimeline,
  updateGame,
  type AchievementView,
  type GameCard,
  type SessionView,
  type SourceKind,
} from "../lib/api";
import {
  capitalize,
  formatCount,
  formatHours,
  formatPct,
  formatShortDate,
  relativeDay,
  sourceLabel,
} from "../lib/format";
import { background, media } from "../lib/media";
import { AchievementRow } from "../components/AchievementRow";
import { Cover, coverCandidates } from "../components/Cover";
import { Heatmap } from "../components/Heatmap";
import { HorizonRim } from "../components/HorizonRim";
import { SourceIcon } from "../components/SourceIcon";
import { AchievementTimelineList } from "./Achievements";
import { EditProfileDialog } from "./EditProfileDialog";
import "./Profile.css";

type ProfileTab = "perfil" | "conquistas" | "estatisticas" | "atividade";

const tabItems: { id: ProfileTab; label: string }[] = [
  { id: "perfil", label: "Perfil" },
  { id: "conquistas", label: "Conquistas" },
  { id: "estatisticas", label: "Estatísticas" },
  { id: "atividade", label: "Atividade" },
];

const MAX_RULER_TICKS = 80;
const ORIGIN_WEIGHTS = [100, 70, 50, 35, 22];

function SetupIcon({ icon }: { icon: string }) {
  const props = { size: 21 };
  switch (icon) {
    case "graphics-card":
      return <GraphicsCard {...props} />;
    case "memory":
      return <Memory {...props} />;
    case "hard-drives":
      return <HardDrives {...props} />;
    case "monitor":
      return <Monitor {...props} />;
    case "game-controller":
      return <GameController {...props} />;
    case "keyboard":
      return <Keyboard {...props} />;
    case "mouse":
      return <Mouse {...props} />;
    case "headphones":
      return <Headphones {...props} />;
    default:
      return <Cpu {...props} />;
  }
}

function buildRulerTicks(unlocked: number, total: number) {
  const count = Math.min(total, MAX_RULER_TICKS);
  if (count <= 0) return { count: 0, lit: 0 };
  if (total <= MAX_RULER_TICKS) {
    return { count, lit: Math.max(0, Math.min(unlocked, count)) };
  }
  if (unlocked <= 0) return { count, lit: 0 };
  if (unlocked >= total) return { count, lit: count };
  const proportional = Math.round((unlocked / total) * count);
  return {
    count,
    lit: Math.max(1, Math.min(count - 1, proportional)),
  };
}

function formatMonthName(isoDate: string): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return "";
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return dt.toLocaleDateString("pt-BR", { month: "long" });
}

type ActivityEntry =
  | { kind: "session"; ts: number; session: SessionView }
  | { kind: "unlock"; ts: number; ach: AchievementView };

export function Profile() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState<ProfileTab>("perfil");
  const [editing, setEditing] = useState(false);
  const [brokenAvatar, setBrokenAvatar] = useState<string | null>(null);
  const [brokenBanner, setBrokenBanner] = useState<string | null>(null);

  const { data: p, error, refetch } = useQuery({
    queryKey: ["profile"],
    queryFn: getProfile,
  });

  const activeGame = p?.playingNow ?? p?.recent[0] ?? null;

  const { data: activeDetail } = useQuery({
    queryKey: ["game", activeGame?.id],
    queryFn: async () => (await getGame(activeGame!.id)) ?? null,
    enabled: tab === "perfil" && activeGame !== null,
  });

  const { data: stats } = useQuery({
    queryKey: ["stats"],
    queryFn: getStats,
    enabled: tab === "estatisticas",
  });

  const { data: games = [] } = useQuery({
    queryKey: ["profile-games"],
    queryFn: async () =>
      (await listGames({
        installedOnly: false,
        includeHidden: false,
        sort: "recent",
      })) ?? [],
    enabled: tab === "perfil" || editing,
  });

  const { data: timeline = [] } = useQuery({
    queryKey: ["timeline", "all"],
    queryFn: async () => (await unlockTimeline(undefined)) ?? [],
    enabled: tab === "perfil" || tab === "conquistas" || tab === "atividade",
  });

  const { data: sessions = [] } = useQuery({
    queryKey: ["sessions"],
    queryFn: async () => (await recentSessions(100)) ?? [],
    enabled: tab === "atividade",
  });

  const playMutation = useMutation({
    mutationFn: (g: GameCard) =>
      !g.installed && g.sources.includes("steam")
        ? installGame(g.id)
        : launchGame(g.id),
  });

  const pinFavoriteMutation = useMutation({
    mutationFn: ({ gameId, rank }: { gameId: number; rank: number }) =>
      updateGame(gameId, { favoriteRank: rank }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["profile"] });
      void client.invalidateQueries({ queryKey: ["profile-games"] });
    },
  });

  const suggestedFavorites = useMemo(
    () => [...games].sort((a, b) => b.minutes - a.minutes).slice(0, 5),
    [games],
  );

  const whereGames = useMemo(
    () =>
      games
        .filter((g) => g.total > 0 && g.unlocked > 0)
        .sort(
          (a, b) =>
            b.unlocked - a.unlocked || b.unlocked / b.total - a.unlocked / a.total,
        )
        .slice(0, 6),
    [games],
  );

  const activityGroups = useMemo(() => {
    const entries: ActivityEntry[] = [];
    for (const s of sessions) {
      entries.push({ kind: "session", ts: s.endedAt, session: s });
    }
    for (const a of timeline) {
      if (a.unlockedAt !== null) {
        entries.push({ kind: "unlock", ts: a.unlockedAt, ach: a });
      }
    }
    entries.sort((a, b) => b.ts - a.ts);
    const groups: { key: string; title: string; items: ActivityEntry[] }[] = [];
    const byKey = new Map<
      string,
      { key: string; title: string; items: ActivityEntry[] }
    >();
    for (const e of entries) {
      const d = new Date(e.ts * 1000);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      let g = byKey.get(key);
      if (!g) {
        g = { key, title: capitalize(relativeDay(e.ts)), items: [] };
        byKey.set(key, g);
        groups.push(g);
      }
      g.items.push(e);
    }
    return groups;
  }, [sessions, timeline]);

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
  if (!p) return <main className="empty-page">Carregando perfil…</main>;

  const currentYear = new Date().getFullYear();
  const bioLines = p.bio
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const hoursFormatted = formatHours(p.counts.minutes);
  const lastSpace = hoursFormatted.lastIndexOf(" ");
  const hoursValue =
    lastSpace > 0 ? hoursFormatted.slice(0, lastSpace) : hoursFormatted;
  const hoursUnit = lastSpace > 0 ? hoursFormatted.slice(lastSpace + 1) : "";

  const networks = [...new Set(p.accounts.map((k) => k === "steam_family" ? "steam" : k))]
    .filter((k) => k === "steam" || k === "epic" || k === "gog");

  const showAvatarImg = Boolean(p.avatar && brokenAvatar !== p.avatar);
  const showBannerImg = Boolean(p.banner && brokenBanner !== p.banner);

  const activeCover = activeGame ? coverCandidates(activeGame)[0] ?? null : null;
  const activeHero = activeGame
    ? activeDetail?.hero || activeGame.cover || activeCover
    : null;
  const activeCanInstall = Boolean(
    activeGame && !activeGame.installed && activeGame.sources.includes("steam"),
  );
  const activeCanAction = Boolean(
    activeGame && (activeGame.installed || activeCanInstall),
  );
  const ruler = activeGame
    ? buildRulerTicks(activeGame.unlocked, activeGame.total)
    : { count: 0, lit: 0 };

  const recentAchievements = (
    timeline.length > 0 ? timeline : p.trophies
  ).slice(0, 5);

  const hasActivity = p.activity90.some((d) => d.level > 0);
  const firstActivityMonth = p.activity90[0]
    ? formatMonthName(p.activity90[0].date)
    : "";
  const activity90ActiveDays = p.activity90.filter(
    (d) => d.level > 0 || d.minutes > 0 || d.unlocks > 0,
  ).length;
  const activity90Minutes = p.activity90.reduce((sum, d) => sum + d.minutes, 0);
  const activity90Unlocks = p.activity90.reduce((sum, d) => sum + d.unlocks, 0);

  const yearHoursFormatted = formatHours(p.year.minutes);
  const yearHoursSpace = yearHoursFormatted.lastIndexOf(" ");
  const yearHoursValue =
    yearHoursSpace > 0
      ? yearHoursFormatted.slice(0, yearHoursSpace)
      : yearHoursFormatted;
  const yearHoursUnit =
    yearHoursSpace > 0 ? yearHoursFormatted.slice(yearHoursSpace + 1) : "";

  const activePct =
    activeGame && activeGame.total > 0
      ? Math.round((activeGame.unlocked / activeGame.total) * 100)
      : 0;

  const yearActiveDays =
    stats?.activityYear.filter((d) => d.level > 0).length ?? 0;
  const yearTotalMinutes =
    stats?.activityYear.reduce((sum, d) => sum + d.minutes, 0) ?? 0;
  const maxPlayedMinutes = stats?.mostPlayed[0]?.minutes || 1;
  const totalBySource =
    stats?.bySource.reduce((sum, s) => sum + s.count, 0) || 1;

  return (
    <main id="perfil">
      <section className="prof-hero">
        {showBannerImg ? (
          <img
            className="prof-hero-art"
            src={media(p.banner)}
            alt=""
            onError={() => setBrokenBanner(p.banner)}
          />
        ) : (
          <div className="prof-hero-art fallback" aria-hidden="true" />
        )}

        <div className="prof-id">
          <HorizonRim shape="circle" className="prof-ava">
            {showAvatarImg ? (
              <img
                src={media(p.avatar)}
                alt={p.name || "Sua foto"}
                onError={() => setBrokenAvatar(p.avatar)}
              />
            ) : (
              <div className="prof-ava-fallback">
                {(p.name || "J")[0]?.toUpperCase()}
              </div>
            )}
          </HorizonRim>

          <div className="prof-who">
            <h1>{p.name || "Jogador"}</h1>

            {networks.length > 0 && (
              <div className="prof-line">
                {networks.map((kind) => {
                  const name = p.accountNames?.[kind]?.trim();
                  const label = sourceLabel(kind);
                  return (
                    <span key={kind} className="prof-network" tabIndex={0}
                      role="img" aria-label={name ? `${label} · ${name}` : label}
                      data-tooltip={name || label}>
                      <span aria-hidden="true"><SourceIcon kind={kind} size={20} /></span>
                    </span>
                  );
                })}
              </div>
            )}

            {bioLines.length > 0 ? (
              <button
                type="button"
                className="prof-bio"
                title="Editar bio"
                onClick={() => setEditing(true)}
              >
                {bioLines.map((line, i) => (
                  <span key={i}>{line}</span>
                ))}
              </button>
            ) : (
              <button
                type="button"
                className="prof-bio empty"
                onClick={() => setEditing(true)}
              >
                <PencilSimple size={15} />
                Escreva uma bio
              </button>
            )}
          </div>
        </div>

        <div className="prof-actions">
          <button
            type="button"
            className="prof-btn"
            onClick={() => setEditing(true)}
          >
            <PencilSimple size={16} />
            Editar perfil
          </button>
          <button
            type="button"
            className="prof-btn icon"
            title="Sair da conta"
            aria-label="Sair da conta"
            onClick={() => {
              void signOut().then(() => navigate("/entrar"));
            }}
          >
            <SignOut size={18} />
          </button>
        </div>
      </section>

      <div className="prof-numbers">
        <div className={"big" + (p.counts.minutes === 0 ? " zero" : "")}>
          <div className="num">
            {hoursValue}
            {hoursUnit && <span>{hoursUnit}</span>}
          </div>
          <small>jogadas no total</small>
        </div>
        <div className={p.counts.achievements === 0 ? "zero" : ""}>
          <div className="num">{formatCount(p.counts.achievements)}</div>
          <small>conquistas</small>
        </div>
        <div className={p.counts.games === 0 ? "zero" : ""}>
          <div className="num">{formatCount(p.counts.games)}</div>
          <small>jogos</small>
        </div>
        <div className={p.counts.finished === 0 ? "zero" : ""}>
          <div className="num">{formatCount(p.counts.finished)}</div>
          <small>finalizados</small>
        </div>
        <div className={p.counts.complete === 0 ? "zero" : ""}>
          <div className="num">{formatCount(p.counts.complete)}</div>
          <small>completos</small>
        </div>
      </div>

      <div className="prof-tabs" role="tablist">
        {tabItems.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? "on" : ""}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "perfil" && (
        <div className="prof-main">
          <div className="prof-col">
            {activeGame && (
              <section>
                <h2>Jogando agora</h2>
                <article className="prof-now">
                  {activeHero && (
                    <img
                      className="prof-now-bg"
                      src={media(activeHero)}
                      alt=""
                    />
                  )}
                  <div className="prof-now-in">
                    <Link
                      to={"/jogo/" + activeGame.id}
                      className="prof-now-cov-link"
                      aria-label={"Abrir " + activeGame.name}
                    >
                      {activeCover ? (
                        <img
                          className="prof-now-cov"
                          src={media(activeCover)}
                          alt=""
                        />
                      ) : (
                        <div className="prof-now-cov empty">
                          <GameController size={28} />
                        </div>
                      )}
                    </Link>

                    <div className="prof-now-info">
                      <h3>
                        <Link to={"/jogo/" + activeGame.id}>
                          {activeGame.name}
                        </Link>
                      </h3>
                      <div className="prof-now-meta">
                        {activeGame.sources[0] && (
                          <SourceIcon kind={activeGame.sources[0]} size={15} />
                        )}
                        <span>
                          {activeGame.sources[0]
                            ? `${sourceLabel(activeGame.sources[0])}, `
                            : ""}
                          {formatHours(activeGame.minutes)}
                        </span>
                      </div>

                      {activeGame.total > 0 && (
                        <>
                          <div
                            className="prof-ruler"
                            role="img"
                            aria-label={`${activeGame.unlocked} de ${activeGame.total} conquistas`}
                          >
                            {Array.from({ length: ruler.count }, (_, idx) => (
                              <i
                                key={idx}
                                className={idx < ruler.lit ? "on" : ""}
                              />
                            ))}
                          </div>
                          <div className="prof-ruler-meta">
                            <p className="prof-ruler-label">
                              {activeGame.unlocked} de {activeGame.total}{" "}
                              conquistas
                            </p>
                            <span className="prof-ruler-pct">{activePct}%</span>
                          </div>
                        </>
                      )}
                    </div>

                    {activeCanAction && (
                      <button
                        type="button"
                        className="prof-btn pri"
                        disabled={playMutation.isPending}
                        onClick={() => playMutation.mutate(activeGame)}
                      >
                        {activeCanInstall ? (
                          <DownloadSimple size={16} weight="bold" />
                        ) : (
                          <Play size={16} weight="fill" />
                        )}
                        {activeCanInstall ? "Instalar" : "Jogar"}
                      </button>
                    )}
                  </div>
                </article>
                {playMutation.error && (
                  <p role="alert">{String(playMutation.error)}</p>
                )}
              </section>
            )}

            <section>
              <h2>
                Jogos favoritos <small>escolha até 5</small>
              </h2>
              {p.favorites.length > 0 ? (
                <div className="prof-favs">
                  {p.favorites.slice(0, 5).map((g, i) => {
                    const coverUrl = coverCandidates(g)[0];
                    return (
                      <Link
                        key={g.id}
                        to={"/jogo/" + g.id}
                        className={"prof-fav-card" + (i === 0 ? " first" : "")}
                        title={g.name}
                      >
                        {i === 0 && (
                          <span
                            className="prof-crown-badge"
                            aria-label="Favorito número 1"
                          >
                            <CrownSimple weight="fill" className="crown" />
                          </span>
                        )}
                        {coverUrl ? (
                          <img src={media(coverUrl)} alt={g.name} />
                        ) : (
                          <div className="prof-fav-empty">{g.name}</div>
                        )}
                        <span className="prof-fav-cap" aria-hidden="true">
                          <b>{g.name}</b>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              ) : suggestedFavorites.length > 0 ? (
                <>
                  <div className="prof-favs">
                    {suggestedFavorites.map((g, i) => {
                      const coverUrl = coverCandidates(g)[0];
                      return (
                        <button
                          key={g.id}
                          type="button"
                          className="prof-slot"
                          title={`Fixar ${g.name}`}
                          disabled={pinFavoriteMutation.isPending}
                          onClick={() =>
                            pinFavoriteMutation.mutate({
                              gameId: g.id,
                              rank: i + 1,
                            })
                          }
                        >
                          {i === 0 && (
                            <span className="prof-slot-crown">
                              <CrownSimple weight="fill" className="crown" />
                            </span>
                          )}
                          {coverUrl ? (
                            <img src={media(coverUrl)} alt={g.name} />
                          ) : (
                            <div className="prof-slot-fallback">{g.name}</div>
                          )}
                          <span className="prof-slot-add">
                            <i>
                              <Plus size={13} weight="bold" />
                            </i>
                            {i === 0 ? "Favorito principal" : "Fixar"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="prof-hint">
                    Mostrando os seus mais jogados como sugestão. Clique pra
                    fixar.
                  </p>
                </>
              ) : (
                <button
                  type="button"
                  className="prof-empty-box"
                  onClick={() => setEditing(true)}
                >
                  <CrownSimple size={22} weight="fill" />
                  <div>
                    <b>Escolha seus 5 jogos favoritos</b>
                    <span>Destaque os jogos que mais marcaram você.</span>
                  </div>
                </button>
              )}
            </section>

            {p.recent.length > 0 && (
              <section>
                <h2>
                  Jogos recentes <Link to="/biblioteca">Ver todos</Link>
                </h2>
                <div className="prof-recent">
                  {p.recent.slice(0, 5).map((g) => (
                    <Cover
                      key={g.id}
                      game={g}
                      onChange={() => void client.invalidateQueries()}
                    />
                  ))}
                </div>
              </section>
            )}

            <section>
              <h2>
                Conquistas recentes <Link to="/conquistas">Ver todas</Link>
              </h2>
              {recentAchievements.length > 0 ? (
                <div className="prof-unl">
                  {recentAchievements.map((a) => (
                    <Link
                      key={a.id}
                      to={"/jogo/" + a.gameId}
                      className="prof-unl-item"
                    >
                      {a.icon ? (
                        <img
                          className="prof-unl-icon"
                          src={media(a.icon)}
                          alt=""
                        />
                      ) : (
                        <div className="prof-unl-icon fallback">
                          <Trophy size={20} weight="fill" />
                        </div>
                      )}
                      <div className="prof-unl-body">
                        <b>{a.name}</b>
                        {a.description && <small>{a.description}</small>}
                      </div>
                      <div className="prof-unl-when">
                        {a.unlockedAt !== null && (
                          <span>{formatShortDate(a.unlockedAt, false)}</span>
                        )}
                        <span className="prof-unl-game">{a.gameName}</span>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="prof-empty-note">
                  Suas próximas conquistas desbloqueadas aparecem aqui.
                </p>
              )}
            </section>
          </div>

          <aside className="prof-col">
            <section>
              <h2>{currentYear}</h2>
              <div className="prof-year">
                <div className={p.year.games === 0 ? "zero" : ""}>
                  <div className="num">{formatCount(p.year.games)}</div>
                  <small>jogos</small>
                </div>
                <div className={p.year.finished === 0 ? "zero" : ""}>
                  <div className="num">{formatCount(p.year.finished)}</div>
                  <small>finalizados</small>
                </div>
                <div className={p.year.minutes === 0 ? "zero" : ""}>
                  <div className="num">
                    {yearHoursValue}
                    {yearHoursUnit && <span>{yearHoursUnit}</span>}
                  </div>
                  <small>jogadas</small>
                </div>
              </div>
            </section>

            <section>
              <h2>
                Mapa de atividade <small>últimos 90 dias</small>
              </h2>
              {hasActivity ? (
                <div className="prof-heat-card">
                  <div className="prof-heat-stats">
                    <div>
                      <b>{formatCount(activity90ActiveDays)}</b>
                      <span>
                        {activity90ActiveDays === 1 ? "dia ativo" : "dias ativos"}
                      </span>
                    </div>
                    <div>
                      <b>{formatHours(activity90Minutes)}</b>
                      <span>jogadas</span>
                    </div>
                    <div>
                      <b>{formatCount(activity90Unlocks)}</b>
                      <span>conquistas</span>
                    </div>
                  </div>
                  <Heatmap days={p.activity90} />
                  <div className="prof-heat-cap">
                    <span>{firstActivityMonth}</span>
                    <span className="prof-heat-legend" aria-hidden="true">
                      <span>Menos</span>
                      <i data-level="0" />
                      <i data-level="1" />
                      <i data-level="2" />
                      <i data-level="3" />
                      <i data-level="4" />
                      <span>Mais</span>
                    </span>
                    <span>hoje</span>
                  </div>
                </div>
              ) : (
                <div className="prof-empty-box">
                  <span className="prof-empty-ic">
                    <GameController size={20} />
                  </span>
                  <div>
                    <b>Sem atividade registrada ainda</b>
                    <span>
                      O mapa começa a encher quando você jogar pelo Orbit.
                    </span>
                  </div>
                </div>
              )}
            </section>

            <section>
              <h2>Onde estão suas conquistas</h2>
              {whereGames.length > 0 ? (
                <div className="prof-where">
                  {whereGames.map((g) => {
                    const coverUrl = coverCandidates(g)[0];
                    const isComplete = g.unlocked >= g.total;
                    const pct = Math.min(
                      100,
                      Math.max(0, (g.unlocked / g.total) * 100),
                    );
                    return (
                      <Link
                        key={g.id}
                        to={"/jogo/" + g.id}
                        className={
                          "prof-where-row" + (isComplete ? " complete" : "")
                        }
                      >
                        {coverUrl ? (
                          <img
                            className="prof-where-cov"
                            src={media(coverUrl)}
                            alt=""
                          />
                        ) : (
                          <div className="prof-where-cov">
                            <GameController size={16} />
                          </div>
                        )}
                        <div className="prof-where-info">
                          <b>{g.name}</b>
                          <div className="prof-where-bar">
                            <i style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                        <span className="prof-where-n">
                          {g.unlocked}/{g.total}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              ) : (
                <p className="prof-empty-note">
                  Seus jogos com conquistas aparecem aqui.
                </p>
              )}
            </section>

            <section>
              <h2>Setup</h2>
              {p.setup.length > 0 ? (
                <div className="prof-gear-card">
                  {p.setup.map((item, idx) => (
                    <div key={idx} className="prof-gear">
                      <span className="prof-gear-ic">
                        <SetupIcon icon={item.icon} />
                      </span>
                      <div>
                        <b>{item.name}</b>
                        <span>{item.kind}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <button
                  type="button"
                  className="prof-empty-box"
                  onClick={() => setEditing(true)}
                >
                  <span className="prof-empty-ic">
                    <DesktopTower size={20} />
                  </span>
                  <div className="prof-empty-text">
                    <b>Mostre seu PC</b>
                    <span>
                      Processador, placa de vídeo, controle e o que mais quiser.
                    </span>
                  </div>
                  <span className="prof-empty-plus" aria-hidden="true">
                    <Plus size={16} weight="bold" />
                  </span>
                </button>
              )}
            </section>
          </aside>
        </div>
      )}

      {tab === "conquistas" && (
        <div className="prof-tab-panel">
          <AchievementTimelineList items={timeline} />
        </div>
      )}

      {tab === "estatisticas" && (
        <div className="prof-tab-panel">
          {!stats ? (
            <p className="empty-list">Carregando estatísticas…</p>
          ) : (
            <>
              <div className="pstats">
                <div className="card">
                  <span className="num">{formatHours(stats.minutes)}</span>
                  <span>jogadas no total</span>
                </div>
                <div className="card">
                  <span className="num">{formatCount(stats.games)}</span>
                  <span>jogos</span>
                </div>
                <div className="card">
                  <span className="num">
                    {formatCount(stats.achievements)}
                  </span>
                  <span>conquistas</span>
                </div>
                <div className="card">
                  <span className="num">{formatCount(stats.complete)}</span>
                  <span>jogos 100%</span>
                </div>
                <div className="card">
                  <span className="num">
                    {Math.round(stats.avgCompletion)}%
                  </span>
                  <span>média de conclusão</span>
                </div>
              </div>

              <div className="card" style={{ marginBottom: 24 }}>
                <div className="hd">
                  <h2>Atividade em {currentYear}</h2>
                  <span className="lbl">
                    {formatHours(yearTotalMinutes)} em {yearActiveDays}{" "}
                    {yearActiveDays === 1 ? "dia" : "dias"}
                  </span>
                </div>
                <Heatmap days={stats.activityYear} />
              </div>

              <div className="card" style={{ marginBottom: 24 }}>
                <h2>Mais jogados</h2>
                {stats.mostPlayed.length ? (
                  <div className="bars">
                    {stats.mostPlayed.slice(0, 8).map((item) => (
                      <div key={item.game.id} className="b">
                        <Link
                          to={"/jogo/" + item.game.id}
                          className="bar-name"
                          title={item.game.name}
                        >
                          {item.game.name}
                        </Link>
                        <div className="tr">
                          <b
                            style={{
                              width:
                                Math.max(
                                  4,
                                  (item.minutes / maxPlayedMinutes) * 100,
                                ) + "%",
                            }}
                          />
                        </div>
                        <span className="h">{formatHours(item.minutes)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="empty-list">Nenhum tempo registrado ainda.</p>
                )}
              </div>

              <div className="pgrid">
                <div className="card">
                  <h2>Conquistas mais raras</h2>
                  {stats.rarest.length ? (
                    <div className="rares">
                      {stats.rarest.slice(0, 4).map((a) => (
                        <Link key={a.id} to={"/jogo/" + a.gameId}>
                          <div className="ic" style={background(a.icon)}>
                            {!a.icon && <Trophy />}
                          </div>
                          <b>{a.name}</b>
                          <span className="rare">
                            {a.globalPct !== null
                              ? formatPct(a.globalPct)
                              : "Emulador"}
                          </span>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <p className="empty-list">Nenhuma conquista rara ainda.</p>
                  )}
                </div>

                <div className="card">
                  <h2>Conquistas por origem</h2>
                  {stats.bySource.length ? (
                    <>
                      <div className="origin">
                        {stats.bySource.map((s, i) => (
                          <i
                            key={s.origin}
                            style={{
                              flex: Math.max(
                                1,
                                (s.count / totalBySource) * 100,
                              ),
                              background: `color-mix(in srgb, var(--accent) ${
                                ORIGIN_WEIGHTS[i % ORIGIN_WEIGHTS.length]
                              }%, var(--line))`,
                            }}
                          />
                        ))}
                      </div>
                      <div className="leg">
                        {stats.bySource.map((s) => (
                          <div key={s.origin}>
                            <b>{formatCount(s.count)}</b>
                            <span className="leg-src">
                              <SourceIcon
                                kind={s.origin as SourceKind}
                                size={13}
                              />
                              {sourceLabel(s.origin)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="empty-list">
                      Nenhuma conquista desbloqueada ainda.
                    </p>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {tab === "atividade" && (
        <div className="prof-tab-panel">
          {activityGroups.length ? (
            activityGroups.map((g) => (
              <section key={g.key} className="day-group">
                <h3 className="day-title">{g.title}</h3>
                <div className="card timeline-group">
                  {g.items.map((item) =>
                    item.kind === "session" ? (
                      <div
                        key={"s-" + item.session.id}
                        className="ar session-row"
                      >
                        <div className="ic">
                          <GameController />
                        </div>
                        <div>
                          <b>
                            Jogou{" "}
                            <Link to={"/jogo/" + item.session.gameId}>
                              {item.session.gameName}
                            </Link>
                          </b>
                          <div className="d">Sessão registrada pelo Orbit</div>
                        </div>
                        <div className="r">
                          <em>{formatHours(item.session.minutes)}</em>
                        </div>
                      </div>
                    ) : (
                      <AchievementRow
                        key={"a-" + item.ach.id}
                        ach={item.ach}
                        showWhen={false}
                      />
                    ),
                  )}
                </div>
              </section>
            ))
          ) : (
            <p className="empty-list">
              Nenhuma sessão ou conquista registrada ainda.
            </p>
          )}
        </div>
      )}

      {editing && (
        <EditProfileDialog
          profile={p}
          games={games}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            void client.invalidateQueries();
          }}
        />
      )}
    </main>
  );
}
