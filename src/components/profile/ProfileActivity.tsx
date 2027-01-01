import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  achievementsOverview,
  unlockTimeline,
  type AchievementsOverview,
  type OverviewGame,
} from "../../lib/services/api";
import { formatCount } from "../../lib/utils/format";
import { media } from "../../lib/utils/media";
import { Button } from "../../ui";
import { AchievementIcon } from "../achievements/AchievementIcon";
import { datedUnlocks, daysAgo, groupDays, type Day, type DayEntry } from "../achievements/achievementYear";
import { useCoverSrc } from "../games/useCoverSrc";
import "./ProfileActivity.css";

const FIRST_DAYS = 5;
const MORE_DAYS = 10;
const ICONS = 4;
/** Na janela estreita o CSS esconde os demais, e o "+N" é outro. */
const NARROW_ICONS = 2;

export const plural = (n: number, one: string, many: string) =>
  `${formatCount(n)} ${n === 1 ? one : many}`;

/** "1 h 13 min", "2 h" ou "33 min". */
export const duration = (minutes: number) =>
  minutes < 60
    ? `${minutes} min`
    : `${formatCount(Math.floor(minutes / 60))} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;

export const useTimeline = () =>
  useQuery({
    queryKey: ["timeline", "all"],
    queryFn: async () => (await unlockTimeline(undefined)) ?? [],
  });

/** A mesma chave da aba Conquistas. */
export const useOverview = () =>
  useQuery({
    queryKey: ["achievements-overview"],
    queryFn: async (): Promise<AchievementsOverview> =>
      (await achievementsOverview()) ?? { games: [], near: [], play: [] },
  });

function Row({ entry, game }: { entry: DayEntry; game: OverviewGame | undefined }) {
  const cover = useCoverSrc(game ?? { cover: null, steamAppid: null });
  const [failed, setFailed] = useState<string | null>(null);
  const hero = game?.hero && game.hero !== failed ? game.hero : null;
  const count = entry.list.length;
  const earned = plural(count, "conquista", "conquistas");
  return (
    <Link to={`/jogo/${entry.gameId}`} className="pf-row">
      {hero && (
        <span className="pf-row-art" aria-hidden="true">
          <img src={media(hero)} alt="" loading="lazy" onError={() => setFailed(hero)} />
        </span>
      )}
      {cover.src ? (
        <img className="pf-row-cov" src={media(cover.src)} alt="" loading="lazy" onError={cover.onError} />
      ) : (
        <span className="pf-row-cov" aria-hidden="true">
          {entry.gameName.charAt(0).toUpperCase()}
        </span>
      )}
      <span className="pf-row-tx">
        <b>{entry.gameName}</b>
        <span>
          {entry.minutes > 0
            ? `Jogou ${duration(entry.minutes)}${count ? ` e ganhou ${earned}` : ""}`
            : `Ganhou ${earned}`}
        </span>
        {entry.closed && <em>Fechou a órbita</em>}
      </span>
      <span className="pf-row-ic">
        {entry.list.slice(0, ICONS).map((a) => (
          <AchievementIcon key={a.id} a={a} size={32} />
        ))}
        {count > ICONS && <strong className="wide">+{count - ICONS}</strong>}
        {count > NARROW_ICONS && <strong className="narrow">+{count - NARROW_ICONS}</strong>}
      </span>
    </Link>
  );
}

function DayItem({
  day,
  now,
  games,
}: {
  day: Day;
  now: Date;
  games: Map<number, OverviewGame>;
}) {
  const ago = daysAgo(day.date, now);
  const weekday = day.date.toLocaleDateString("pt-BR", { weekday: "long" }).replace("-feira", "");
  const month = day.date.toLocaleDateString("pt-BR", { month: "long" }).slice(0, 3);
  const year = day.date.getFullYear() === now.getFullYear() ? "" : ` ${day.date.getFullYear()}`;
  const minutes = day.entries.reduce((sum, e) => sum + e.minutes, 0);
  return (
    <li className="pf-day">
      <div className="pf-date">
        <b>{ago === 0 ? "Hoje" : ago === 1 ? "Ontem" : day.date.getDate()}</b>
        <span>{ago < 2 ? weekday : `${month}${year}, ${weekday}`}</span>
        <small>
          {minutes > 0 && <span>{duration(minutes)}</span>}
          {day.count > 0 && <span>{plural(day.count, "conquista", "conquistas")}</span>}
        </small>
      </div>
      <div className="pf-rows">
        {day.entries.map((entry) => (
          <Row key={entry.gameId} entry={entry} game={games.get(entry.gameId)} />
        ))}
      </div>
    </li>
  );
}

export function ProfileActivity() {
  const timeline = useTimeline();
  const overview = useOverview();
  const [limit, setLimit] = useState(FIRST_DAYS);

  const games = useMemo(
    () => new Map(overview.data?.games.map((g) => [g.id, g])),
    [overview.data],
  );
  const days = useMemo(() => {
    if (!timeline.data || !overview.data) return null;
    const closed = new Map<number, number>();
    for (const g of overview.data.games) if (g.closedAt) closed.set(g.id, g.closedAt);
    const play = overview.data.play.flatMap((p) => {
      const game = games.get(p.gameId);
      return game ? [{ ...p, gameName: game.name }] : [];
    });
    return groupDays(datedUnlocks(timeline.data), closed, play);
  }, [timeline.data, overview.data, games]);
  const error = timeline.error ?? overview.error;
  const now = new Date();

  return (
    <section className="pf-activity">
      <h2>Sua atividade</h2>
      {!days ? (
        error ? (
          <div className="pf-note" role="alert">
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
          <p className="pf-note">Carregando atividade…</p>
        )
      ) : days.length === 0 ? (
        <p className="pf-note">O que você jogar e conquistar aparece aqui, dia por dia.</p>
      ) : (
        <>
          <ol>
            {days.slice(0, limit).map((day) => (
              <DayItem key={day.key} day={day} now={now} games={games} />
            ))}
          </ol>
          {limit < days.length && (
            <Button size="sm" onClick={() => setLimit((l) => l + MORE_DAYS)}>
              Ver dias anteriores
            </Button>
          )}
        </>
      )}
    </section>
  );
}
