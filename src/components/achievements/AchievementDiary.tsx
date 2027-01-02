import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import type { OverviewGame } from "../../lib/services/api";
import { formatCount, formatHours, formatPct } from "../../lib/utils/format";
import { media } from "../../lib/utils/media";
import { Button } from "../../ui";
import { AchievementIcon } from "./AchievementIcon";
import {
  daysAgo,
  entryId,
  iconLimit,
  isRare,
  type Day,
  type DayEntry,
} from "./achievementYear";
import { useCoverSrc } from "../games/useCoverSrc";
import "./AchievementDiary.css";

const PAGE_LIST = 12;
const BIG_ICON = 34;
/** Espaçamento lateral do card grande (22px de cada lado). */
const BIG_PADDING = 44;

/** Capa em miniatura ou, no card grande, a arte larga; se ela falhar, a capa desfocada. */
function Art({ game, name, big }: { game: OverviewGame | undefined; name: string; big: boolean }) {
  const cover = useCoverSrc(game ?? { cover: null, steamAppid: null });
  const [failed, setFailed] = useState<string | null>(null);
  if (!big)
    return cover.src ? (
      <img className="ad-th" src={media(cover.src)} alt="" loading="lazy" onError={cover.onError} />
    ) : (
      <i className="ad-th" aria-hidden="true">
        {name.charAt(0).toUpperCase()}
      </i>
    );
  const hero = game?.hero && game.hero !== failed ? game.hero : null;
  return (
    <span className={"ad-art" + (hero ? "" : " blurred")}>
      {hero ? (
        <img src={media(hero)} alt="" loading="lazy" onError={() => setFailed(hero)} />
      ) : (
        cover.src && <img src={media(cover.src)} alt="" loading="lazy" onError={cover.onError} />
      )}
    </span>
  );
}

/** Jogo só jogado no dia: leva à página dele, sem abrir. */
function PlayedRow({ entry, game }: { entry: DayEntry; game: OverviewGame | undefined }) {
  return (
    <div className="ad-en">
      <Link to={`/jogo/${entry.gameId}`} className="ad-top">
        <Art game={game} name={entry.gameName} big={false} />
        <span className="ad-tx">
          <b>{entry.gameName}</b>
          <small>{formatHours(entry.minutes)} de jogo</small>
        </span>
      </Link>
    </div>
  );
}

function EntryRow({
  entry,
  game,
  big,
  narrow,
  space,
  open,
  onToggle,
}: {
  entry: DayEntry;
  game: OverviewGame | undefined;
  big: boolean;
  narrow: boolean;
  space: number | null;
  open: boolean;
  onToggle: () => void;
}) {
  const [all, setAll] = useState(false);
  const byRarity = useMemo(
    () => [...entry.list].sort((a, b) => (a.globalPct ?? 101) - (b.globalPct ?? 101)),
    [entry],
  );
  const count = entry.list.length;
  const max = big
    ? iconLimit(count, narrow ? 9 : 14, space, BIG_ICON)
    : narrow
      ? 3
      : 6;
  return (
    <div
      className={
        "ad-en" + (big ? " big" : "") + (entry.closed ? " closed" : "") + (open ? " open" : "")
      }
    >
      <button type="button" className="ad-top" aria-expanded={open} onClick={onToggle}>
        <Art game={game} name={entry.gameName} big={big} />
        {big && entry.closed && (
          <svg className="ad-run" aria-hidden="true">
            <rect x="1" y="1" rx="15" pathLength={100} />
          </svg>
        )}
        <span className="ad-tx">
          {entry.closed && <em>Órbita fechada</em>}
          <b>{entry.gameName}</b>
          <small>
            {formatCount(count)} {count === 1 ? "conquista" : "conquistas"}
            {entry.minutes > 0 && ` em ${formatHours(entry.minutes)}`}
            {entry.rarest &&
              `. A mais rara: ${entry.rarest.name}, ${formatPct(entry.rarest.globalPct!)}`}
          </small>
        </span>
        <span className="ad-ic">
          {entry.list.slice(0, max).map((a) => (
            <AchievementIcon key={a.id} a={a} size={big ? BIG_ICON : 28} />
          ))}
          {count > max && <span>+{count - max}</span>}
        </span>
      </button>
      <div className="ad-more" inert={!open}>
        <div>
          {open && (
            <>
              <ul>
                {(all ? byRarity : byRarity.slice(0, PAGE_LIST)).map((a, i) => (
                  <li key={a.id} style={{ "--ad-i": Math.min(i, PAGE_LIST - 1) } as CSSProperties}>
                    <AchievementIcon a={a} size={44} />
                    <span>
                      <b>{a.name}</b>
                      <small>{a.description || "Conquista secreta"}</small>
                    </span>
                    {a.globalPct ? (
                      <strong className={isRare(a.globalPct) ? "ad-rare" : ""}>
                        {formatPct(a.globalPct)}
                      </strong>
                    ) : null}
                  </li>
                ))}
              </ul>
              <p>
                {!all && count > PAGE_LIST && (
                  <Button size="sm" onClick={() => setAll(true)}>
                    Ver todas as {formatCount(count)}
                  </Button>
                )}
                <Link to={`/jogo/${entry.gameId}`}>Abrir {entry.gameName}</Link>
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function AchievementDiary({
  days,
  now,
  games,
  big,
  limit,
  onMore,
  open,
  onOpen,
  flash,
  narrow,
}: {
  days: Day[];
  /** O "hoje" da tela. */
  now: Date;
  games: Map<number, OverviewGame>;
  big: Set<string>;
  limit: number;
  onMore: () => void;
  open: string | null;
  onOpen: (id: string | null) => void;
  flash: string | null;
  narrow: boolean;
}) {
  const shown = days.slice(0, limit);
  const section = useRef<HTMLElement>(null);
  // Largura livre para os ícones dos cards grandes: igual em todos os dias.
  const [space, setSpace] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = section.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const column = el.querySelector<HTMLElement>(".ad-ens");
      if (!column?.clientWidth) return;
      const padding = parseFloat(getComputedStyle(column).paddingLeft) || 0;
      setSpace(column.clientWidth - padding - BIG_PADDING);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <section className="ad-diary" aria-label="Diário" ref={section}>
      {shown.map((day, i) => {
        const ago = daysAgo(day.date, now);
        const newMonth = i === 0 || shown[i - 1].date.getMonth() !== day.date.getMonth();
        return (
          <div key={day.key}>
            {newMonth && (
              <h2 className="ad-mo">{day.date.toLocaleDateString("pt-BR", { month: "long" })}</h2>
            )}
            <article
              className={"ad-day" + (flash === day.key ? " flash" : "")}
              data-day={day.key}
              data-reveal=""
            >
              <div className="ad-date">
                <b>{day.date.getDate()}</b>
                <span>
                  {ago === 0
                    ? "hoje"
                    : ago === 1
                      ? "ontem"
                      : day.date
                          .toLocaleDateString("pt-BR", { weekday: "long" })
                          .replace("-feira", "")}
                </span>
              </div>
              <div className="ad-ens">
                {day.entries.map((entry) => {
                  const id = entryId(day, entry);
                  if (!entry.list.length)
                    return <PlayedRow key={id} entry={entry} game={games.get(entry.gameId)} />;
                  return (
                    <EntryRow
                      key={id}
                      entry={entry}
                      game={games.get(entry.gameId)}
                      big={big.has(id)}
                      narrow={narrow}
                      space={space}
                      open={open === id}
                      onToggle={() => onOpen(open === id ? null : id)}
                    />
                  );
                })}
              </div>
            </article>
          </div>
        );
      })}
      {limit < days.length && (
        <Button className="ad-older" onClick={onMore}>
          Ver dias anteriores
        </Button>
      )}
    </section>
  );
}
