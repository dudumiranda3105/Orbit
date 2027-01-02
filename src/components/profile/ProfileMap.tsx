import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { ActivityDay } from "../../lib/services/api";
import { useLit } from "../../lib/hooks/useLit";
import { GameController } from "../../ui";
import { duration, plural } from "./ProfileActivity";
import "./ProfileMap.css";

const CELL = 25;
const STAR = "M0-10.5L2.5-2.5L10.5 0L2.5 2.5L0 10.5L-2.5 2.5L-10.5 0L-2.5-2.5Z";
const STEPS: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 };

const dateOf = (day: ActivityDay) => new Date(day.date + "T12:00");
const longDate = (day: ActivityDay) =>
  dateOf(day).toLocaleDateString("pt-BR", { day: "numeric", month: "long" });

/** Últimos 90 dias em estrelas: uma coluna por semana. */
function Sky({ days }: { days: ActivityDay[] }) {
  const [hot, setHot] = useState<number | null>(null);
  const last = days.length - 1;
  const first = dateOf(days[0]).getDay();
  const cols = Math.ceil((first + days.length) / 7);
  const max = Math.max(1, ...days.map((d) => d.unlocks));
  const active = days.filter((d) => d.unlocks || d.minutes).length;
  const unlocks = days.reduce((sum, d) => sum + d.unlocks, 0);
  const day = hot === null ? null : days[hot];

  // Pelo teclado: cima e baixo mudam o dia, os lados mudam a semana.
  const onKeyDown = (e: KeyboardEvent) => {
    const step = STEPS[e.key];
    if (!step) return;
    e.preventDefault();
    setHot(Math.max(0, Math.min(last, (hot ?? last) + step)));
  };

  return (
    <>
      <p aria-live="polite">
        {day ? (
          <>
            <b>{longDate(day)}</b>,{" "}
            {day.minutes || day.unlocks
              ? [
                  day.minutes && duration(day.minutes),
                  day.unlocks && plural(day.unlocks, "conquista", "conquistas"),
                ]
                  .filter(Boolean)
                  .join(" e ")
              : "nada por aqui"}
          </>
        ) : (
          <>
            <b>{plural(active, "dia", "dias")}</b> jogando e <b>{unlocks.toLocaleString("pt-BR")}</b>{" "}
            {unlocks === 1 ? "conquista" : "conquistas"}
          </>
        )}
      </p>
      <svg
        viewBox={`0 0 ${cols * CELL} ${7 * CELL + 22}`}
        role="group"
        aria-label={`${plural(active, "dia ativo", "dias ativos")} nos últimos 90`}
        tabIndex={0}
        onFocus={() => setHot((h) => h ?? last)}
        onBlur={() => setHot(null)}
        onKeyDown={onKeyDown}
        onPointerLeave={() => setHot(null)}
      >
        {days.map((d, i) => {
          const place = i + first;
          const week = Math.floor(place / 7);
          const value = Math.min(
            1,
            Math.max(
              d.unlocks ? 0.3 + 0.7 * Math.sqrt(d.unlocks / max) : 0,
              d.minutes ? 0.3 + Math.min(0.7, d.minutes / 420) : 0,
            ),
          );
          return (
            <g
              key={d.date}
              transform={`translate(${week * CELL + CELL / 2} ${(place % 7) * CELL + CELL / 2})`}
              className={hot === i ? "hot" : ""}
              onPointerEnter={() => setHot(i)}
              style={{ "--pf-i": week } as CSSProperties}
            >
              <rect x={-CELL / 2} y={-CELL / 2} width={CELL} height={CELL} fill="transparent" />
              {i === last && <circle className="pf-today" r={10.5} />}
              {value ? (
                <path
                  style={{ opacity: 0.35 + 0.65 * value }}
                  transform={`scale(${0.42 + value * 0.62})`}
                  d={STAR}
                />
              ) : (
                <circle className="pf-off" r={1.5} />
              )}
            </g>
          );
        })}
        {days.map(
          (d, i) =>
            dateOf(d).getDate() === 1 && (
              <text key={d.date} x={Math.floor((i + first) / 7) * CELL + 4} y={7 * CELL + 17}>
                {dateOf(d).toLocaleDateString("pt-BR", { month: "long" })}
              </text>
            ),
        )}
      </svg>
    </>
  );
}

export function ProfileMap({ days }: { days: ActivityDay[] }) {
  const root = useRef<HTMLElement>(null);
  const active = days.some((d) => d.level > 0 || d.minutes > 0 || d.unlocks > 0);
  useLit(root, active);
  return (
    <section className="pf-map" ref={root}>
      <h2>Seus últimos 90 dias</h2>
      {active ? (
        <div data-reveal="">
          <Sky days={days} />
        </div>
      ) : (
        <div className="pf-map-empty">
          <GameController size={20} />
          <div>
            <b>Sem atividade registrada ainda</b>
            <span>O mapa começa a encher quando você jogar pelo Orbit.</span>
          </div>
        </div>
      )}
    </section>
  );
}
