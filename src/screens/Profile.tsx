import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Clock,
  Cpu,
  CrownSimple,
  Diamond,
  GameController,
  GraphicsCard,
  HardDrives,
  Headphones,
  Keyboard,
  Memory,
  Monitor,
  Mouse,
  PencilSimple,
  SignOut,
  Storefront,
  Trophy,
} from "@phosphor-icons/react";
import { signOut } from "../lib/supabase";
import {
  getProfile,
  getStats,
  listGames,
  recentSessions,
  unlockTimeline,
  type AchievementView,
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
import { background } from "../lib/media";
import { AchievementRow } from "../components/AchievementRow";
import { Cover } from "../components/Cover";
import { Heatmap } from "../components/Heatmap";
import { SourceIcon } from "../components/SourceIcon";
import { AchievementTimelineList } from "./Achievements";
import { EditProfileDialog } from "./EditProfileDialog";

type ProfileTab = "perfil" | "jogos" | "conquistas" | "estatisticas" | "atividade";

const tabItems: { id: ProfileTab; label: string }[] = [
  { id: "perfil", label: "Perfil" },
  { id: "jogos", label: "Jogos" },
  { id: "conquistas", label: "Conquistas" },
  { id: "estatisticas", label: "Estatísticas" },
  { id: "atividade", label: "Atividade" },
];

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

type ActivityEntry =
  | { kind: "session"; ts: number; session: SessionView }
  | { kind: "unlock"; ts: number; ach: AchievementView };

const ORIGIN_WEIGHTS = [100, 70, 50, 35, 22];

export function Profile() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState<ProfileTab>("perfil");
  const [editing, setEditing] = useState(false);

  const { data: p, error, refetch } = useQuery({
    queryKey: ["profile"],
    queryFn: getProfile,
  });

  const { data: stats } = useQuery({
    queryKey: ["stats"],
    queryFn: getStats,
    enabled: tab === "estatisticas",
  });

  const { data: games = [] } = useQuery({
    queryKey: ["profile-games"],
    queryFn: () =>
      listGames({
        installedOnly: false,
        includeHidden: false,
        sort: "recent",
      }),
    enabled: tab === "jogos" || editing,
  });

  const { data: timeline = [] } = useQuery({
    queryKey: ["timeline", "all"],
    queryFn: () => unlockTimeline(undefined),
    enabled: tab === "conquistas" || tab === "atividade",
  });

  const { data: sessions = [] } = useQuery({
    queryKey: ["sessions"],
    queryFn: async () => (await recentSessions(100)) ?? [],
    enabled: tab === "atividade",
  });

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

  const activeGame = p.playingNow ?? p.recent[0] ?? null;
  const activePct =
    activeGame && activeGame.total > 0
      ? Math.round((activeGame.unlocked / activeGame.total) * 100)
      : 0;
  const currentYear = new Date().getFullYear();
  const bioParagraphs = p.bio
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const yearActiveDays =
    stats?.activityYear.filter((d) => d.level > 0).length ?? 0;
  const yearTotalMinutes =
    stats?.activityYear.reduce((sum, d) => sum + d.minutes, 0) ?? 0;
  const maxPlayedMinutes = stats?.mostPlayed[0]?.minutes || 1;
  const totalBySource =
    stats?.bySource.reduce((sum, s) => sum + s.count, 0) || 1;

  return (
    <main id="perfil">
      <div className="pbanner" style={background(p.banner)} />
      <section className="wrap" style={{ paddingTop: 0 }}>
        <div className="phead">
          <div className="pav">
            <div className="av" style={background(p.avatar)}>
              {!p.avatar && (p.name[0] || "J")}
            </div>
          </div>
          <div className="pid">
            <div className="pname">
              <h1>{p.name || "Jogador"}</h1>
            </div>
            {p.accounts.length > 0 && (
              <div className="plinks">
                {p.accounts.map((kind) => (
                  <span key={kind} title={sourceLabel(kind)}>
                    <SourceIcon kind={kind} size={22} />
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="pnums">
            <div>
              <span className="num">{formatCount(p.counts.games)}</span>
              <span>Jogos</span>
            </div>
            <div>
              <span className="num">{formatCount(p.counts.finished)}</span>
              <span>Finalizados</span>
            </div>
            <div>
              <span className="num">{formatCount(p.counts.complete)}</span>
              <span>Completos</span>
            </div>
            <div>
              <span className="num">
                {formatCount(p.counts.achievements, true)}
              </span>
              <span>Conquistas</span>
            </div>
            <div>
              <span className="num">{formatHours(p.counts.minutes)}</span>
              <span>Horas</span>
            </div>
          </div>
          <div className="phead-actions">
            <button
              type="button"
              className="btn soft sm"
              onClick={() => setEditing(true)}
            >
              <PencilSimple size={16} />
              Editar perfil
            </button>
            <button
              type="button"
              className="btn soft sm"
              onClick={() => {
                void signOut().then(() => navigate("/entrar"));
              }}
            >
              <SignOut size={16} />
              Sair da conta
            </button>
          </div>
        </div>

        <div className="ptabs" role="tablist">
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
          <div className="pcols">
            <div>
              <div className="blk">
                <h2>Bio</h2>
                {bioParagraphs.length ? (
                  bioParagraphs.map((line, i) => (
                    <p key={i} className="bio">
                      {line}
                    </p>
                  ))
                ) : (
                  <button
                    type="button"
                    className="prompt-card"
                    onClick={() => setEditing(true)}
                  >
                    Escreva uma bio
                  </button>
                )}
              </div>

              <div className="blk">
                <h2>Jogos favoritos</h2>
                {p.favorites.length ? (
                  <div className="favs favs-ranked">
                    {p.favorites.slice(0, 5).map((g, i) => (
                      <Link
                        key={g.id}
                        to={"/jogo/" + g.id}
                        className={"c fav" + i}
                        title={g.name}
                      >
                        {i === 0 && (
                          <CrownSimple
                            weight="fill"
                            className="crown"
                            aria-label="Favorito número 1"
                          />
                        )}
                        <div
                          className={"art" + (!g.cover ? " empty" : "")}
                          style={background(g.cover)}
                        >
                          {!g.cover && <span>{g.name}</span>}
                        </div>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <button
                    type="button"
                    className="prompt-card"
                    onClick={() => setEditing(true)}
                  >
                    Escolha seus 5 jogos favoritos
                  </button>
                )}
              </div>

              {p.recent.length > 0 && (
                <div className="blk">
                  <div className="hd">
                    <h2>Jogos recentes</h2>
                    <Link to="/biblioteca">Ver todos</Link>
                  </div>
                  <div className="favs">
                    {p.recent.slice(0, 5).map((g) => (
                      <Link
                        key={g.id}
                        to={"/jogo/" + g.id}
                        className="c"
                        title={g.name}
                      >
                        <div
                          className={"art" + (!g.cover ? " empty" : "")}
                          style={background(g.cover)}
                        >
                          {!g.cover && <span>{g.name}</span>}
                        </div>
                        <div
                          className="s"
                          style={{ justifyContent: "space-between", marginTop: 6 }}
                        >
                          <span className="stars">
                            {g.rating ? "★".repeat(g.rating) : ""}
                          </span>
                          <span>
                            {g.lastPlayed
                              ? formatShortDate(g.lastPlayed, false)
                              : ""}
                          </span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              <div className="blk">
                <h2>Vitrine de troféus</h2>
                {p.trophies.length ? (
                  <div className="troph">
                    {p.trophies.map((a) => (
                      <Link
                        key={a.id}
                        to={"/jogo/" + a.gameId}
                        className={"ic" + (a.icon ? "" : " noicon")}
                        title={`${a.name} (${a.gameName})`}
                        style={background(a.icon)}
                      >
                        {!a.icon && (
                          <>
                            <Trophy weight="fill" />
                            <span>{a.name}</span>
                          </>
                        )}
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="empty-list">
                    Suas conquistas mais raras aparecem aqui.
                  </p>
                )}
              </div>
            </div>

            <aside className="pside">
              {activeGame && (
                <div className="sblk">
                  <h3>Jogando agora</h3>
                  <Link to={"/jogo/" + activeGame.id} className="now">
                    <div
                      className={"art" + (!activeGame.cover ? " empty" : "")}
                      style={background(activeGame.cover)}
                    />
                    <div>
                      <b>{activeGame.name}</b>
                      <div className="s">
                        {activeGame.sources[0] && (
                          <SourceIcon kind={activeGame.sources[0]} />
                        )}
                        {activeGame.sources[0]
                          ? `${sourceLabel(activeGame.sources[0])}, `
                          : ""}
                        {formatHours(activeGame.minutes)}
                      </div>
                      {activeGame.total > 0 && (
                        <div
                          className="s"
                          style={{ color: "var(--accent)", fontWeight: 600 }}
                        >
                          <Trophy weight="fill" />
                          {activeGame.unlocked} de {activeGame.total}
                        </div>
                      )}
                    </div>
                  </Link>
                  {activeGame.total > 0 && (
                    <div className="prog" style={{ margin: "12px 0 0" }}>
                      <div className="bar">
                        <b style={{ width: activePct + "%" }} />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="sblk">
                <h3>{currentYear}</h3>
                <div className="trio">
                  <div>
                    <span className="num">{formatCount(p.year.games)}</span>
                    <span>Jogos</span>
                  </div>
                  <div>
                    <span className="num">{formatCount(p.year.finished)}</span>
                    <span>Finalizados</span>
                  </div>
                  <div>
                    <span className="num">
                      {formatCount(Math.floor(p.year.minutes / 60))}
                    </span>
                    <span>Horas</span>
                  </div>
                </div>
              </div>

              <div className="sblk">
                <div className="hd">
                  <h3>Mapa de atividade</h3>
                  <span className="lbl">últimos 90 dias</span>
                </div>
                <div className="hm">
                  <div className="dl">
                    <span>D</span>
                    <span />
                    <span>T</span>
                    <span />
                    <span>Q</span>
                    <span />
                    <span>S</span>
                  </div>
                  <div style={{ flex: 1 }}>
                    <Heatmap days={p.activity90} />
                  </div>
                </div>
              </div>

              <div className="sblk">
                <h3>Destaques</h3>
                <div className="kv2">
                  <Storefront />
                  <span>Loja mais usada</span>
                  <b>
                    {p.highlights.topSource ? (
                      <>
                        <SourceIcon kind={p.highlights.topSource} />
                        {sourceLabel(p.highlights.topSource)}
                      </>
                    ) : (
                      "Nenhuma"
                    )}
                  </b>
                </div>
                <div className="kv2">
                  <Clock />
                  <span>Tempo médio por jogo</span>
                  <b>{formatHours(Math.round(p.highlights.avgMinutesPerGame))}</b>
                </div>
                <div className="kv2">
                  <Trophy />
                  <span>Jogos com 100%</span>
                  <b>
                    {Math.round(p.highlights.completePct)}%{" "}
                    <small>
                      ({p.highlights.completeCount} de {p.counts.games})
                    </small>
                  </b>
                </div>
                <div className="kv2">
                  <Diamond />
                  <span>Conquista mais rara</span>
                  <b>
                    {p.highlights.rarest?.globalPct !== null &&
                    p.highlights.rarest?.globalPct !== undefined
                      ? formatPct(p.highlights.rarest.globalPct)
                      : "Nenhuma"}
                  </b>
                </div>
              </div>

              <div className="sblk">
                <h3>Setup</h3>
                {p.setup.length ? (
                  <div>
                    {p.setup.map((item, idx) => (
                      <div key={idx} className="gear2">
                        <span className="gear-ic">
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
                    className="prompt-card"
                    onClick={() => setEditing(true)}
                  >
                    Adicione seu setup
                  </button>
                )}
              </div>
            </aside>
          </div>
        )}

        {tab === "jogos" && (
          <div>
            {games.length ? (
              <div className="grid">
                {games.map((g) => (
                  <Cover
                    key={g.id}
                    game={g}
                    onChange={() => client.invalidateQueries()}
                  />
                ))}
              </div>
            ) : (
              <p className="empty-list">Nenhum jogo na biblioteca ainda.</p>
            )}
          </div>
        )}

        {tab === "conquistas" && <AchievementTimelineList items={timeline} />}

        {tab === "estatisticas" && (
          <div>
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
                                flex: Math.max(1, (s.count / totalBySource) * 100),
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
                                <SourceIcon kind={s.origin as SourceKind} size={13} />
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
          <div>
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
      </section>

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
