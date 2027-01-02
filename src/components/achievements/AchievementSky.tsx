import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type RefObject,
} from "react";
import type { OverviewGame } from "../../lib/services/api";
import { capitalize, formatCount, formatPct } from "../../lib/utils/format";
import { media } from "../../lib/utils/media";
import { useLoop } from "../../lib/hooks/useLoop";
import { useSize } from "../../lib/hooks/useSize";
import { useAccentKey } from "../../lib/hooks/useAccentKey";
import { cssRgb } from "../../ui/webgl/blackHoleGl";
import { prefersReducedMotion } from "../../ui/foundation/motion";
import { AchievementIcon } from "./AchievementIcon";
import {
  dayKey,
  periodIndex,
  periodLength,
  periodStart,
  RECENT,
  SKY_WIDTH,
  stackMoons,
  starPositions,
  type Day,
  type Star,
} from "./achievementYear";
import {
  createBrush,
  createSkyAnim,
  drawSky,
  HORIZON_SAG,
  HORIZON_TOP,
  horizonY,
  settle,
  SKY_HEIGHT,
  transition,
  type Brush,
  type Point,
} from "./skyCanvas";
import { useCoverSrc } from "../games/useCoverSrc";
import type { HoleApi } from "./YearHoles";
import { FRONT_Y } from "./yearOrbit";
import "./AchievementSky.css";

const FALLBACK_WIDTH = 1228;
const plural = (n: number, one: string, many: string) =>
  `${formatCount(n)} ${n === 1 ? one : many}`;
const MONTHS = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];
const HORIZON = `M0 ${horizonY(0)}Q${SKY_WIDTH / 2} ${HORIZON_TOP - HORIZON_SAG} ${SKY_WIDTH} ${horizonY(SKY_WIDTH)}`;

interface DayBar {
  day: Day;
  index: number;
  x: number;
  y: number;
  length: number;
  closed: Day["entries"];
}
type Hot = { star: Star; bar?: undefined } | { bar: DayBar; star?: undefined };

function Moon({
  game,
  name,
  style,
  on,
}: {
  game: OverviewGame | undefined;
  name: string;
  style: CSSProperties;
  on: boolean;
}) {
  const cover = useCoverSrc(game ?? { cover: null, steamAppid: null });
  return (
    <span className={"as-moon" + (on ? " on" : "")} style={style} aria-hidden="true">
      {cover.src ? (
        <img src={media(cover.src)} alt="" onError={cover.onError} />
      ) : (
        <i>{name.charAt(0).toUpperCase()}</i>
      )}
    </span>
  );
}

function Tip({ hot }: { hot: Hot }) {
  if (hot.star) {
    const a = hot.star.a;
    return (
      <>
        <AchievementIcon a={a} size={46} />
        <p>
          <b>{a.name}</b>
          <span>{a.gameName}</span>
          <span>Só {formatPct(a.globalPct!)} dos jogadores têm</span>
        </p>
      </>
    );
  }
  const { day, closed } = hot.bar;
  const weekday = day.date.toLocaleDateString("pt-BR", { weekday: "long" }).replace("-feira", "");
  return (
    <p>
      <b>{plural(day.count, "conquista", "conquistas")}</b>
      <span>
        {capitalize(weekday)}, {day.date.getDate()} de {MONTHS[day.date.getMonth()]}
      </span>
      <span>
        {closed.length
          ? "Você fechou " + closed.map((e) => e.gameName).join(" e ")
          : day.entries
              .slice(0, 2)
              .map((e) => e.gameName)
              .join(", ")}
      </span>
    </p>
  );
}

/** Meses com rótulo: os que têm o dia 15 dentro do período. */
function monthLabels(period: number, now: Date) {
  const start = periodStart(period, now);
  return Array.from({ length: 12 }, (_, i) => new Date(start.getFullYear(), start.getMonth() + i, 15))
    .map((date) => ({ date, index: periodIndex(date, period, now) }))
    .filter((m) => m.index >= 0 && m.index < periodLength(period))
    .map(({ date, index }) => ({ month: MONTHS[date.getMonth()], index }));
}

export function AchievementSky({
  period,
  now,
  days,
  games,
  holes,
  onDay,
}: {
  /** Ano, ou `RECENT` para os últimos 4 meses. */
  period: number;
  /** O "hoje" da tela, o mesmo que montou os dias. */
  now: Date;
  days: Day[];
  games: Map<number, OverviewGame>;
  holes: RefObject<HoleApi | null>;
  onDay: (key: string) => void;
}) {
  const [box, measured] = useSize<HTMLDivElement>(0);
  // Só começa a animar com a largura medida, senão o segundo render cortaria a entrada.
  const ready = measured > 0 || typeof ResizeObserver === "undefined";
  const width = measured || FALLBACK_WIDTH;
  const k = width / SKY_WIDTH;
  const side = Math.max(40, (width - FALLBACK_WIDTH) / 2) / k;
  const length = periodLength(period);
  const xAt = useCallback(
    (index: number) => side + (index / (length - 1)) * (SKY_WIDTH - side * 2),
    [side, length],
  );
  const accentKey = useAccentKey();

  const { bars, stars } = useMemo(() => {
    const xOf = (date: Date) => xAt(periodIndex(date, period, now));
    const max = Math.max(...days.map((d) => d.count), 1);
    return {
      bars: days.map((day): DayBar => {
        const index = periodIndex(day.date, period, now);
        const x = xAt(index);
        return {
          day,
          index,
          x,
          y: horizonY(x),
          length: 8 + 118 * Math.sqrt(day.count / max),
          closed: day.entries.filter((e) => e.closed),
        };
      }),
      stars: starPositions(
        days.flatMap((d) => d.entries.flatMap((e) => e.list)),
        xOf,
        side,
      ),
    };
  }, [days, side, period, now, xAt]);

  const moons = useMemo(() => {
    const list = bars.flatMap((bar) =>
      bar.closed.map((entry, i) => ({
        bar,
        entry,
        x: bar.x * k,
        y: (bar.y - bar.length - 2) * k - 14 - i * 25,
      })),
    );
    const ys = stackMoons(list);
    return list.map((moon, i) => ({ ...moon, y: ys[i] }));
  }, [bars, k]);

  const [hovered, setHot] = useState<{ bars: DayBar[]; value: Hot } | null>(null);
  // Um hover antigo não vale para um céu novo.
  const hot = hovered?.bars === bars ? hovered.value : null;

  const canvas = useRef<HTMLCanvasElement>(null);
  const anim = useRef(createSkyAnim());
  const brush = useRef<Brush | null>(null);
  const previous = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const scene = useRef({ side, length, hot, period });
  scene.current = { side, length, hot, period };

  const paint = useCallback(
    (t: number) => {
      if (!brush.current) return;
      const { side, length, hot, period } = scene.current;
      drawSky(brush.current, anim.current, {
        t,
        side,
        days: length,
        barWidth: period === RECENT ? 6 : 3.4,
        still: prefersReducedMotion(),
        hotDay: hot?.bar ? hot.bar.index : -1,
        hotStar: hot?.star?.a.id ?? null,
        hovering: !!hot,
        onArrive: () => holes.current?.flash(period),
      });
    },
    [holes],
  );

  useLayoutEffect(
    () => () => {
      // Desmontagem (e a segunda montagem do StrictMode): a entrada recomeça do zero.
      clearTimeout(timer.current);
      previous.current = null;
      anim.current = createSkyAnim();
    },
    [],
  );

  useLayoutEffect(() => {
    if (!ready || !canvas.current) return;
    const color = getComputedStyle(document.documentElement).getPropertyValue("--accent-text");
    brush.current = createBrush(canvas.current, width, cssRgb(color));
    if (prefersReducedMotion()) paint(performance.now());
  }, [ready, width, accentKey, paint]);

  /** Centro do buraco da frente da órbita, nas medidas do céu. */
  const holeAt = (): Point => {
    const el = box.current!;
    const orbit = el.parentElement?.querySelector<HTMLElement>(".yh");
    if (!orbit) return { x: SKY_WIDTH / 2, y: SKY_HEIGHT };
    const outer = el.getBoundingClientRect();
    const inner = orbit.getBoundingClientRect();
    return { x: (inner.x + inner.width / 2 - outer.x) / k, y: (inner.y - outer.y + FRONT_Y) / k };
  };

  useLayoutEffect(() => {
    if (!ready) return;
    const before = previous.current;
    previous.current = period;
    if (before === period || prefersReducedMotion()) {
      settle(anim.current, bars, stars);
      if (prefersReducedMotion()) paint(performance.now());
      return;
    }
    const first = before === null;
    const born = transition(anim.current, bars, stars, {
      first,
      origin: holeAt(),
      now: performance.now(),
    });
    clearTimeout(timer.current);
    if (first) timer.current = setTimeout(() => holes.current?.flash(period), born);
    else holes.current?.flash(before);
  }, [ready, period, bars, stars]);

  useEffect(() => {
    if (prefersReducedMotion()) paint(performance.now());
  }, [hot, paint]);

  useLoop(canvas, (_, now) => paint(now));

  const move = (event: PointerEvent) => {
    const rect = box.current!.getBoundingClientRect();
    const x = (event.clientX - rect.left) / k;
    const y = (event.clientY - rect.top) / k;
    let star: Star | undefined;
    let distance = 17 / k;
    for (const s of stars) {
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < distance) [distance, star] = [d, s];
    }
    if (star) return setHot({ bars, value: { star } });
    let bar: DayBar | undefined;
    distance = 12 / k;
    if (y > 210)
      for (const b of bars) {
        const d = Math.abs(b.x - x);
        if (d < distance) [distance, bar] = [d, b];
      }
    setHot(bar ? { bars, value: { bar } } : null);
  };
  const tip = hot?.star
    ? { x: hot.star.x, y: hot.star.y }
    : hot?.bar
      ? {
          x: hot.bar.x,
          // Com lua, a dica fica acima da mais alta.
          y: hot.bar.closed.length
            ? Math.min(...moons.filter((m) => m.bar === hot.bar).map((m) => m.y - 14)) / k
            : hot.bar.y - hot.bar.length - 6,
        }
      : null;
  const open = () => {
    const key = hot?.star ? dayKey(hot.star.a.unlockedAt) : hot?.bar?.day.key;
    if (key) onDay(key);
  };

  const closedCount = bars.reduce((sum, b) => sum + b.closed.length, 0);
  const total = days.reduce((sum, d) => sum + d.count, 0);

  return (
    <div
      className={"as-sky" + (hot ? " hot" : "")}
      ref={box}
      style={{ height: SKY_HEIGHT * k }}
      onPointerMove={move}
      onPointerLeave={() => setHot(null)}
      onClick={open}
    >
      <svg
        viewBox={`0 0 ${SKY_WIDTH} ${SKY_HEIGHT}`}
        role="img"
        aria-label={`Céu ${period === RECENT ? "dos últimos 4 meses" : "de " + period}: ${plural(total, "conquista", "conquistas")}, ${plural(stars.length, "rara", "raras")} e ${plural(closedCount, "órbita fechada", "órbitas fechadas")}. Os detalhes estão no diário.`}
      >
        <defs>
          <radialGradient id="as-air" cx=".5" cy=".5" r=".5">
            <stop offset="0" stopColor="var(--accent-text)" stopOpacity=".2" />
            <stop offset="1" stopColor="var(--accent-text)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="as-rim">
            <stop offset="0" stopColor="var(--accent-text)" stopOpacity="0" />
            <stop offset=".5" stopColor="var(--accent-text)" />
            <stop offset="1" stopColor="var(--accent-text)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <ellipse cx={SKY_WIDTH / 2} cy={HORIZON_TOP + 8} rx={SKY_WIDTH * 0.5} ry={120} fill="url(#as-air)" />
        <path className="as-ground" d={`${HORIZON}V${SKY_HEIGHT}H0Z`} />
        <path className="as-limb" d={HORIZON} />
        {monthLabels(period, now).map(({ month, index }) => {
          const x = xAt(index);
          return (
            <text key={month} x={x} y={horizonY(x) + 26 / k ** 0.5} style={{ fontSize: 12.5 / k }}>
              {width < 1000 ? month.slice(0, 3) : month}
            </text>
          );
        })}
      </svg>
      <canvas ref={canvas} className="as-cv" aria-hidden="true" />
      {moons.map(({ bar, entry, x, y }) => (
        <Moon
          key={bar.day.key + ":" + entry.gameId}
          game={games.get(entry.gameId)}
          name={entry.gameName}
          on={hot?.bar === bar}
          style={
            {
              left: x,
              top: y,
              "--as-delay": (0.75 + (Math.abs(bar.x - SKY_WIDTH / 2) / SKY_WIDTH) * 0.6).toFixed(2) + "s",
            } as CSSProperties
          }
        />
      ))}
      {hot && tip && (
        <div
          className={"as-tip" + (tip.x * k > width - 300 ? " left" : "")}
          style={{ left: tip.x * k, top: tip.y * k }}
          aria-hidden="true"
        >
          <Tip hot={hot} />
        </div>
      )}
    </div>
  );
}
