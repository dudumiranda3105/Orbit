import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  getStats,
  listGames,
  unlockTimeline,
  type AchievementView,
  type GameCard,
  type StatsView,
} from "../../lib/services/api";
import { formatCount, formatHours, formatPct } from "../../lib/utils/format";
import { media } from "../../lib/utils/media";
import { useLit } from "../../lib/hooks/useLit";
import { useSize } from "../../lib/hooks/useSize";
import { Button } from "../../ui";
import { AchievementIcon } from "../achievements/AchievementIcon";
import { rarestPerGame } from "../achievements/achievementYear";
import { coverCandidates } from "../games/Cover";
import {
  hourCounts,
  nightShare,
  phaseCounts,
  plural,
  yearHabits,
  yearStats,
} from "./statsMath";
import { useCoverSrc } from "../games/useCoverSrc";
import { Vortex } from "./Vortex";
import "./ProfileStats.css";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const WEEKDAYS = [
  "aos domingos",
  "às segundas",
  "às terças",
  "às quartas",
  "às quintas",
  "às sextas",
  "aos sábados",
];
const MAX_PLANETS = 8;

const longDate = (date: string) =>
  new Date(date + "T12:00").toLocaleDateString("pt-BR", { day: "numeric", month: "long" });

/** Setas andam pelos itens; devolve `null` para as outras teclas. */
function arrowStep(e: KeyboardEvent, from: number, last: number) {
  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!step) return null;
  e.preventDefault();
  return Math.max(0, Math.min(last, from + step));
}

/** O brilho das curvas, mais forte no meio. */
const Rim = ({ id }: { id: string }) => (
  <linearGradient id={id}>
    <stop offset="0" stopColor="var(--accent-text)" stopOpacity="0" />
    <stop offset=".5" stopColor="var(--accent-text)" />
    <stop offset="1" stopColor="var(--accent-text)" stopOpacity="0" />
  </linearGradient>
);

const RING = 600;
const CENTER = RING / 2;
const RADIUS = 158;

function Year({ stats, timeline }: { stats: StatsView; timeline: AchievementView[] }) {
  const days = stats.activityYear;
  const year = new Date().getFullYear();
  const summary = useMemo(() => yearStats(days), [days]);
  const habits = useMemo(() => yearHabits(timeline), [timeline]);
  const [hot, setHot] = useState<number | null>(null);
  const mouse = useRef({ x: 0, y: 0 });
  const [ring, width] = useSize<HTMLDivElement>(640);
  const day = hot === null ? undefined : days[hot];
  const angle = (i: number) => (i / Math.max(1, days.length)) * 360;
  const now = summary.today;
  const count = day ? day.unlocks : summary.total;

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    mouse.current.x = (e.clientX - box.left) / box.width - 0.5;
    mouse.current.y = (e.clientY - box.top) / box.height - 0.5;
  };

  return (
    <section className="ps-year" data-reveal="">
      <div
        className="ps-ring"
        ref={ring}
        onPointerMove={move}
        onPointerLeave={() => (mouse.current.x = mouse.current.y = 0)}
      >
        <div className="ps-hole">
          <Vortex shadow={(width / RING) * 72} mouse={mouse} />
        </div>
        <svg
          viewBox={`0 0 ${RING} ${RING}`}
          tabIndex={0}
          role="group"
          aria-label={`${plural(summary.total, "conquista", "conquistas")} em ${year}. Use as setas para ver cada dia.`}
          onPointerLeave={() => setHot(null)}
          onBlur={() => setHot(null)}
          onKeyDown={(e) => {
            const last = now < 0 ? days.length - 1 : now;
            const next = arrowStep(e, hot ?? last + 1, last);
            if (next !== null) setHot(next);
          }}
        >
          <circle cx={CENTER} cy={CENTER} r={RADIUS - 7} className="ps-base" />
          {days.map(({ date, unlocks, minutes }, i) => {
            const length = unlocks
              ? 9 + 82 * Math.sqrt(unlocks / summary.max)
              : minutes
                ? 7
                : 0;
            const future = now >= 0 && i > now;
            return (
              <g
                key={date}
                transform={`rotate(${angle(i)} ${CENTER} ${CENTER})`}
                className={hot === i ? "hot" : undefined}
                onPointerEnter={() => !future && setHot(i)}
              >
                <rect
                  x={CENTER - 1.5}
                  y={CENTER - RADIUS - 96}
                  width={3.4}
                  height={104}
                  fill="transparent"
                />
                {length ? (
                  <rect
                    className="ps-ray"
                    x={CENTER - 1.1}
                    y={CENTER - RADIUS - length}
                    width={2.2}
                    height={length}
                    rx={1.1}
                    style={
                      {
                        transformOrigin: `${CENTER}px ${CENTER - RADIUS}px`,
                        "--i": i,
                      } as CSSProperties
                    }
                  />
                ) : (
                  <circle
                    className={future ? "ps-future" : "ps-zero"}
                    cx={CENTER}
                    cy={CENTER - RADIUS}
                    r={0.9}
                  />
                )}
              </g>
            );
          })}
          {now >= 0 && (
            <g transform={`rotate(${angle(now)} ${CENTER} ${CENTER})`}>
              <circle className="ps-today" cx={CENTER} cy={CENTER - RADIUS + 7} r={5} />
            </g>
          )}
          {MONTHS.map((month, i) => {
            const first = days.findIndex((d) => Number(d.date.slice(5, 7)) === i + 1);
            if (first < 0) return null;
            const a = ((angle(first) + 15) * Math.PI) / 180;
            return (
              <text
                key={month}
                x={CENTER + Math.sin(a) * (RADIUS + 118)}
                y={CENTER - Math.cos(a) * (RADIUS + 118) + 4}
              >
                {month}
              </text>
            );
          })}
        </svg>
        <p className="ps-num" aria-live="polite">
          <b>{formatCount(count)}</b>
          <span>{day ? longDate(day.date) : count === 1 ? "conquista" : "conquistas"}</span>
        </p>
      </div>
      <div className="ps-year-text">
        <h2>Seu ano de {year}</h2>
        {summary.active ? (
          <>
            <p className="ps-sub">Cada raio é um dia. Quanto maior, mais conquistas.</p>
            <dl>
              {summary.best && (
                <div>
                  <dt>Dia mais forte</dt>
                  <dd>
                    {longDate(summary.best.date)}
                    <span>{plural(summary.best.unlocks, "conquista", "conquistas")}</span>
                  </dd>
                </div>
              )}
              {summary.streak && (
                <div>
                  <dt>Maior sequência</dt>
                  <dd>
                    {plural(summary.streak.length, "dia", "dias")}
                    <span>até {longDate(summary.streak.end)}</span>
                  </dd>
                </div>
              )}
              <div>
                <dt>Dias ativos</dt>
                <dd>
                  {formatCount(summary.active)}
                  {habits.games > 0 && (
                    <span>com conquistas em {plural(habits.games, "jogo", "jogos")}</span>
                  )}
                </dd>
              </div>
              {habits.hour !== null && habits.weekday !== null && (
                <div>
                  <dt>Seu horário</dt>
                  <dd>
                    {habits.hour}h<span>mais {WEEKDAYS[habits.weekday]}</span>
                  </dd>
                </div>
              )}
            </dl>
          </>
        ) : (
          <p className="ps-sub">Nada registrado neste ano ainda. Seu primeiro raio nasce no próximo jogo.</p>
        )}
      </div>
    </section>
  );
}

type Played = StatsView["mostPlayed"][number];

/** A arte no planeta: o hero e, se faltar ou falhar, a capa. */
function PlanetArt({ item, on, turn, style }: {
  item: Played;
  on: boolean;
  turn: number;
  style: CSSProperties;
}) {
  const sources = [item.hero, ...coverCandidates(item.game)].filter((s): s is string => !!s);
  const [tries, setTries] = useState(0);
  const src = media(sources[tries]);
  return src ? (
    <img
      src={src}
      alt=""
      className={on ? "on" : undefined}
      style={{ ...style, rotate: `${turn}deg` }}
      onError={() => setTries((n) => n + 1)}
    />
  ) : null;
}

function Moon({ game }: { game: GameCard }) {
  const cover = useCoverSrc(game);
  const src = media(cover.src);
  return src ? (
    <img src={src} alt="" onError={cover.onError} />
  ) : (
    <i aria-hidden="true">{game.name.slice(0, 1)}</i>
  );
}

function Planets({ played, totalMinutes }: { played: Played[]; totalMinutes: number }) {
  const [ref, w] = useSize<HTMLDivElement>();
  const [selected, setSelected] = useState(0);
  const moons = useRef<(HTMLButtonElement | null)[]>([]);
  const list = played.slice(0, MAX_PLANETS);
  const on = Math.min(selected, list.length - 1);
  const k = Math.min(1, w / 1228);
  const R = w * 0.95;
  const top = 60 + 116 * k;
  const orbit = R + 62 * k + 10;
  const cx = w / 2;
  const cy = top + R;
  const height = top + 210 + 130 * k;
  const max = list[0].minutes;
  const current = list[on];
  const pad = 74 * k;
  const at = (i: number) =>
    list.length === 1 ? cx : pad + (i * (w - 2 * pad)) / (list.length - 1);
  const arc = (x: number) => cy - Math.sqrt(orbit * orbit - (x - cx) ** 2);
  const inHours = current.minutes >= 60;
  const amount = inHours ? Math.floor(current.minutes / 60) : current.minutes;
  const share = totalMinutes > 0 ? Math.round((current.minutes / totalMinutes) * 100) : 0;

  return (
    <section className="ps-planets" data-reveal="">
      <h2>Mais jogados</h2>
      <div className="ps-sky" ref={ref} style={{ height }}>
        <svg width={w} height={height} aria-hidden="true">
          <defs>
            <Rim id="ps-orbit-rim" />
          </defs>
          <path
            d={`M0 ${arc(0)}A${orbit} ${orbit} 0 0 1 ${w} ${arc(w)}`}
            stroke="url(#ps-orbit-rim)"
          />
        </svg>
        <div className="ps-window">
          <div className="ps-ball" style={{ width: 2 * R, height: 2 * R, left: cx - R, top }}>
            {list.map((item, i) => (
              <PlanetArt
                key={item.game.id}
                item={item}
                on={i === on}
                turn={i === on ? 0 : i < on ? -9 : 9}
                style={{
                  left: R - cx,
                  width: w,
                  height: height - top,
                  transformOrigin: `50% ${R}px`,
                }}
              />
            ))}
          </div>
        </div>
        <div className="ps-planet-text" key={current.game.id} style={{ top: top + 62 * k + 26 }}>
          <Link to={"/jogo/" + current.game.id}>{current.game.name}</Link>
          <p>
            <strong>{formatCount(amount)}</strong>{" "}
            {inHours ? (amount === 1 ? "hora" : "horas") : amount === 1 ? "minuto" : "minutos"}
          </p>
          <span>{share || "menos de 1"}% de todo o seu tempo jogado</span>
        </div>
        {list.map(({ game, minutes }, i) => {
          const x = at(i);
          const size = k * (50 + 54 * Math.sqrt(minutes / max));
          return (
            <button
              type="button"
              className="ps-moon"
              key={game.id}
              ref={(el) => {
                moons.current[i] = el;
              }}
              // um ponto só de Tab, para o foco não trocar o jogo no caminho até o link
              tabIndex={i === on ? 0 : -1}
              onKeyDown={(e) => {
                const last = list.length - 1;
                const next =
                  e.key === "Home" ? 0 : e.key === "End" ? last : arrowStep(e, i, last);
                if (next === null) return;
                e.preventDefault();
                setSelected(next);
                moons.current[next]?.focus();
              }}
              aria-pressed={i === on}
              aria-label={`${game.name}, ${formatHours(minutes)}`}
              style={
                { left: x, top: arc(x), width: size, height: size, "--i": i } as CSSProperties
              }
              onPointerEnter={() => setSelected(i)}
              onFocus={() => setSelected(i)}
              onClick={() => setSelected(i)}
            >
              <Moon game={game} />
              <span>{formatHours(minutes)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Hours({ timeline }: { timeline: AchievementView[] }) {
  const counts = useMemo(() => hourCounts(timeline), [timeline]);
  const [hot, setHot] = useState<number | null>(null);
  const share = nightShare(counts);
  const max = Math.max(...counts);
  const peak = counts.indexOf(max);
  const shown = hot ?? peak;
  const W = 600;
  const H = 230;
  const y = (x: number) => 172 + 26 * ((x - W / 2) / (W / 2)) ** 2;
  return (
    <section className="ps-hours" data-reveal="">
      <h2>Seu horário de conquistas</h2>
      {share === null ? (
        <p className="ps-sub">Suas conquistas ainda não têm horário.</p>
      ) : (
        <>
          <p className="ps-sub">{share}% das suas conquistas vêm entre 18h e 5h.</p>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            tabIndex={0}
            role="group"
            aria-label={`Pico às ${peak}h. Use as setas para ver cada hora.`}
            onPointerLeave={() => setHot(null)}
            onBlur={() => setHot(null)}
            onKeyDown={(e) => {
              // as barras começam às 6h
              const next = arrowStep(e, (shown + 18) % 24, 23);
              if (next !== null) setHot((next + 6) % 24);
            }}
          >
            <defs>
              <Rim id="ps-horizon-rim" />
            </defs>
            {counts.map((_, i) => {
              const hour = (i + 6) % 24;
              const value = counts[hour];
              const x = 24 + i * 24;
              const length = value ? 6 + 118 * Math.sqrt(value / max) : 0;
              return (
                <g
                  key={hour}
                  className={hour === shown ? "on" : undefined}
                  onPointerEnter={() => setHot(hour)}
                >
                  <rect x={x - 12} y={0} width={24} height={H} fill="transparent" />
                  {length > 0 && (
                    <rect
                      className="ps-ray"
                      x={x - 4}
                      y={y(x) - length - 3}
                      width={8}
                      height={length}
                      rx={4}
                      style={
                        {
                          transformOrigin: `${x}px ${y(x)}px`,
                          "--i": i * 5,
                        } as CSSProperties
                      }
                    />
                  )}
                  {hour === shown && (
                    <text className="ps-value" x={x} y={y(x) - length - 13}>
                      {formatCount(value)}
                    </text>
                  )}
                  {/* a marca vizinha da hora escolhida some para os textos não se cruzarem */}
                  {(hour === shown || (i % 6 === 0 && Math.abs(i - ((shown + 18) % 24)) !== 1)) && (
                    <text x={x} y={y(x) + 24}>
                      {hour}h
                    </text>
                  )}
                </g>
              );
            })}
            <path
              className="ps-horizon"
              d={`M0 ${y(0)}Q${W / 2} ${2 * 172 - y(0)} ${W} ${y(W)}`}
              stroke="url(#ps-horizon-rim)"
            />
          </svg>
          <p className="ps-hidden" aria-live="polite">
            {hot === null ? "" : `${hot}h, ${plural(counts[hot], "conquista", "conquistas")}`}
          </p>
        </>
      )}
    </section>
  );
}

/** Fase da lua com a fração `f` acesa. */
function moonPath(f: number, r = 30) {
  if (f === 1) return `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${r} ${r} 0 0 1 0 ${-r}Z`;
  const rx = Math.abs(1 - 2 * f) * r;
  return `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${rx} ${r} 0 0 ${f > 0.5 ? 1 : 0} 0 ${-r}Z`;
}

const PHASES = [
  [0, "Nenhuma conquista"],
  [0.28, "Menos da metade"],
  [0.76, "Passou da metade"],
  [1, "Órbita fechada"],
] as const;

function Phases({ games, average }: { games: GameCard[]; average: number }) {
  const counts = useMemo(() => phaseCounts(games), [games]);
  return (
    <section className="ps-phases">
      <h2>Em que fase estão seus jogos</h2>
      {counts.some(Boolean) ? (
        <>
          {Math.round(average) > 0 && (
            <p className="ps-sub">
              Em média, você conclui {Math.round(average)}% de cada jogo que começa.
            </p>
          )}
          <ul>
            {PHASES.map(([lit, label], i) => (
              <li key={label}>
                <svg viewBox="-36 -36 72 72" aria-hidden="true">
                  <circle r={30} />
                  {lit > 0 && <path d={moonPath(lit)} />}
                </svg>
                <b>{formatCount(counts[i])}</b>
                <span>{label}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="ps-sub">Seus jogos com conquistas aparecem aqui.</p>
      )}
    </section>
  );
}

function Rarest({ timeline }: { timeline: AchievementView[] }) {
  const list = useMemo(() => rarestPerGame(timeline, 5), [timeline]);
  return (
    <section className="ps-rare">
      <h2>Suas mais raras</h2>
      {list.length ? (
        <ul>
          {list.map((a) => (
            <li key={a.id}>
              <Link to={"/jogo/" + a.gameId}>
                <div>
                  <AchievementIcon a={a} size={92} />
                </div>
                <strong>{formatPct(a.globalPct!)}</strong>
                <b>{a.name}</b>
                <span>{a.gameName}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ps-sub">Suas conquistas mais raras aparecem aqui.</p>
      )}
    </section>
  );
}

export function ProfileStats() {
  const stats = useQuery({ queryKey: ["stats"], queryFn: getStats });
  const timeline = useQuery({
    queryKey: ["timeline", "all"],
    queryFn: async () => (await unlockTimeline(undefined)) ?? [],
  });
  const games = useQuery({
    queryKey: ["profile-games"],
    queryFn: async () =>
      (await listGames({ installedOnly: false, includeHidden: false, sort: "recent" })) ?? [],
  });
  const root = useRef<HTMLDivElement>(null);
  const ready = !!(stats.data && timeline.data && games.data);
  // os mais jogados podem aparecer num refetch, já com a página montada
  useLit(root, ready, !!stats.data?.mostPlayed.length);

  if (!ready) {
    const error = stats.error ?? timeline.error ?? games.error;
    return error ? (
      <div className="ps-wait">
        <p role="alert">{String(error)}</p>
        <Button
          onClick={() => {
            void stats.refetch();
            void timeline.refetch();
            void games.refetch();
          }}
        >
          Tentar de novo
        </Button>
      </div>
    ) : (
      <div className="ps-wait">Carregando estatísticas…</div>
    );
  }

  const s = stats.data!;
  return (
    <div className="ps" ref={root}>
      <Year stats={s} timeline={timeline.data!} />
      {s.mostPlayed.length ? (
        <Planets played={s.mostPlayed} totalMinutes={s.minutes} />
      ) : (
        <section>
          <h2>Mais jogados</h2>
          <p className="ps-sub">Seus jogos mais jogados aparecem aqui depois que você jogar.</p>
        </section>
      )}
      <div className="ps-two">
        <Hours timeline={timeline.data!} />
        <Phases games={games.data!} average={s.avgCompletion} />
      </div>
      <Rarest timeline={timeline.data!} />
    </div>
  );
}
