import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  achievementsOverview,
  unlockTimeline,
  type AchievementsOverview,
  type AchievementView,
} from "../../lib/services/api";
import { formatCount } from "../../lib/utils/format";
import { useCountUp } from "../../lib/hooks/useCountUp";
import { useLit } from "../../lib/hooks/useLit";
import { AchievementDiary } from "../../components/achievements/AchievementDiary";
import { AchievementSide } from "../../components/achievements/AchievementSide";
import { AchievementSky } from "../../components/achievements/AchievementSky";
import { SourceIcon } from "../../components/shared/SourceIcon";
import {
  bigCards,
  datedUnlocks,
  dayKey,
  entryId,
  groupDays,
  inPeriod,
  isRare,
  periodCounts,
  RECENT,
  rarestPerGame,
} from "../../components/achievements/achievementYear";
import { YearHoles, type HoleApi } from "../../components/achievements/YearHoles";
import { Tabs, Button } from "../../ui";
import { prefersReducedMotion } from "../../ui/foundation/motion";
import "./Achievements.css";

type OriginTab = "all" | "steam" | "emu" | "retro";

const tabLabels: Record<OriginTab, string> = {
  all: "Todas",
  steam: "Steam",
  emu: "Sem loja",
  retro: "Emulador",
};

const originOptions = (Object.keys(tabLabels) as OriginTab[]).map((value) => ({
  value,
  label: (
    <>
      {value !== "all" && <SourceIcon kind={value} size={20} />}
      {tabLabels[value]}
    </>
  ),
}));

const FIRST_DAYS = 8;
const MORE_DAYS = 12;
const NARROW = 1080;

const plural = (n: number, one: string, many: string) =>
  `${formatCount(n)} ${n === 1 ? one : many}`;

function Count({ to }: { to: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useCountUp(ref, to);
  return (
    <>
      <span ref={ref} aria-hidden="true" />
      <span className="as-sr">{formatCount(to)}</span>
    </>
  );
}

/** Hoje ("AAAA-MM-DD"); muda na virada do dia ou quando a janela volta. */
function useToday() {
  const [today, setToday] = useState(() => dayKey(Date.now() / 1000));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      setToday(dayKey(Date.now() / 1000));
      // Um só alarme, para a próxima meia-noite (o computador pode ter dormido: daí o foco).
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(check, midnight.getTime() - now.getTime() + 50);
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
}

function Board({ unlocks, overview }: { unlocks: AchievementView[]; overview: AchievementsOverview }) {
  const [tab, setTab] = useState<OriginTab>("all");
  const [picked, setPicked] = useState<number | null>(null);
  const [limit, setLimit] = useState(FIRST_DAYS);
  const [open, setOpen] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [narrow, setNarrow] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const holes = useRef<HoleApi | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  // O filtro só aparece com duas origens, e só com as que há.
  const present = originOptions.filter((o) => unlocks.some((a) => a.origin === o.value));
  const severalOrigins = present.length > 1;
  const origin = severalOrigins && present.some((o) => o.value === tab) ? tab : "all";

  const games = useMemo(() => new Map(overview.games.map((g) => [g.id, g])), [overview]);
  const list = useMemo(
    () => (origin === "all" ? unlocks : unlocks.filter((a) => a.origin === origin)),
    [unlocks, origin],
  );
  const dated = useMemo(() => datedUnlocks(list), [list]);
  // O tempo jogado não tem origem: some quando o filtro escolhe uma.
  const play = useMemo(
    () =>
      origin === "all"
        ? overview.play.flatMap((p) => {
            const game = games.get(p.gameId);
            return game ? [{ ...p, gameName: game.name }] : [];
          })
        : [],
    [overview, games, origin],
  );
  // O mesmo "agora" para os períodos, o céu e o diário.
  const today = useToday();
  const now = useMemo(() => new Date(today + "T12:00"), [today]);
  const periods = useMemo(() => periodCounts(dated, now, play), [dated, now, play]);
  // 0 é um período válido: só `null` quer dizer que não há nenhum.
  const period = periods.some((p) => p.year === picked)
    ? picked!
    : (periods[periods.length - 1]?.year ?? null);
  const inside = useMemo(
    () =>
      period === null
        ? []
        : dated.filter((a) => inPeriod(new Date(a.unlockedAt * 1000), period, now)),
    [dated, period, now],
  );
  const days = useMemo(() => {
    if (period === null) return [];
    const closed = new Map<number, number>();
    for (const g of overview.games) if (g.closedAt) closed.set(g.id, g.closedAt);
    return groupDays(
      inside,
      closed,
      play.filter((p) => inPeriod(new Date(p.day + "T12:00"), period, now)),
    );
  }, [inside, play, period, overview, now]);
  const skyDays = useMemo(() => days.filter((d) => d.count > 0), [days]);
  const big = useMemo(() => bigCards(days), [days]);
  const rarest = useMemo(() => rarestPerGame(list), [list]);

  useLit(root, days, limit, overview);

  useEffect(() => {
    const scroller = root.current?.closest<HTMLElement>(".app-window");
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setNarrow(scroller.clientWidth <= NARROW));
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const restart = () => {
    setLimit(FIRST_DAYS);
    setOpen(null);
  };

  const goDay = (key: string) => {
    const index = days.findIndex((d) => d.key === key);
    if (index < 0) return;
    setLimit((l) => Math.max(l, index + 3));
    setOpen(entryId(days[index], days[index].entries[0]));
    setFlash(key);
    timers.current.forEach(clearTimeout);
    timers.current = [
      setTimeout(() => {
        const el = root.current?.querySelector(`[data-day="${key}"]`);
        const scroller = root.current?.closest<HTMLElement>(".app-window");
        if (!el || !scroller) return;
        scroller.scrollTo?.({
          top:
            scroller.scrollTop +
            el.getBoundingClientRect().top -
            (parseFloat(getComputedStyle(el).scrollMarginTop) || 0),
          behavior: prefersReducedMotion() ? "auto" : "smooth",
        });
      }, 40),
      setTimeout(() => setFlash(null), 1900),
    ];
  };

  const rare = inside.filter((a) => isRare(a.globalPct)).length;
  const closed = days.reduce((sum, d) => sum + d.entries.filter((e) => e.closed).length, 0);
  const total = period === null ? list.length : inside.length;
  const summary = [
    closed > 0 && plural(closed, "órbita fechada", "órbitas fechadas"),
    rare > 0 && plural(rare, "rara", "raras"),
  ]
    .filter(Boolean)
    .join(" e ");

  return (
    <div ref={root}>
      <div className="as-hd">
        <div>
          <h1>
            <Count to={total} /> {total === 1 ? "conquista" : "conquistas"}
            {period !== null && (period === RECENT ? " nos últimos 4 meses" : ` em ${period}`)}
          </h1>
          <p>
            {period === null
              ? "Sem data de desbloqueio, então não há o que desenhar no céu."
              : `${summary ? summary + ". " : ""}No total, ${list.length === 1 ? "é" : "são"} ${formatCount(list.length)} desde ${periods[0].year}.`}
          </p>
        </div>
        {severalOrigins && (
          <Tabs
            options={[originOptions[0], ...present]}
            value={origin}
            onChange={(next) => {
              setTab(next);
              restart();
            }}
          />
        )}
      </div>

      {period !== null && (
        <>
          <AchievementSky period={period} now={now} days={skyDays} games={games} holes={holes} onDay={goDay} />
          {periods.length > 1 && (
            <YearHoles
              years={periods}
              active={period}
              api={holes}
              onSelect={(next) => {
                setPicked(next);
                restart();
              }}
            />
          )}
          <p className="as-key">
            <span>
              <i className="as-key-ray" />
              um dia
            </span>
            <span>
              <i className="as-key-star" />
              rara, mais alta quanto mais rara
            </span>
            <span>
              <i className="as-key-moon" />
              órbita fechada
            </span>
          </p>
        </>
      )}

      <div className="as-cols">
        <div>
          {period !== null && (
            <AchievementDiary
              key={period}
              days={days}
              now={now}
              games={games}
              big={big}
              limit={limit}
              onMore={() => setLimit((l) => l + MORE_DAYS)}
              open={open}
              onOpen={setOpen}
              flash={flash}
              narrow={narrow}
            />
          )}
        </div>
        <AchievementSide near={overview.near} games={games} rarest={rarest} />
      </div>
    </div>
  );
}

export function Achievements() {
  const timeline = useQuery({
    queryKey: ["timeline", "all"],
    queryFn: () => unlockTimeline(undefined),
  });
  const overview = useQuery({
    queryKey: ["achievements-overview"],
    queryFn: achievementsOverview,
  });
  const error = timeline.error ?? overview.error;

  return (
    <main id="conquistas">
      {timeline.data && overview.data ? (
        timeline.data.length ? (
          <Board unlocks={timeline.data} overview={overview.data} />
        ) : (
          <div className="as-state">
            <h1>Nenhuma conquista ainda</h1>
            <p>Jogue um jogo com conquistas ou conecte uma conta em Configurações.</p>
          </div>
        )
      ) : error ? (
        <div className="as-state" role="alert">
          {String(error)}{" "}
          <Button
            size="sm"
            onClick={() => {
              void timeline.refetch();
              void overview.refetch();
            }}
          >
            Tentar de novo
          </Button>
        </div>
      ) : (
        <p className="as-state empty-list">Carregando conquistas…</p>
      )}
    </main>
  );
}
