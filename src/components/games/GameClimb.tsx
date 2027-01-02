import { useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import type { AchievementView } from "../../lib/services/api";
import { formatLongDate } from "../../lib/utils/format";
import { useLit } from "../../lib/hooks/useLit";
import { useSize } from "../../lib/hooks/useSize";
import { AchievementIcon } from "../achievements/AchievementIcon";
import {
  CLIMB_HEIGHT,
  climbDays,
  climbGeometry,
  climbMarks,
  nearestDay,
  type ClimbDay,
} from "./gameClimbMath";
import "./GameClimb.css";

const TIP_ICONS = 6;
const count = (day: ClimbDay) => (day.list.length === 1 ? "1 conquista" : `${day.list.length} conquistas`);
const share = (day: ClimbDay, total: number) => `${Math.round((day.count / total) * 100)}% do jogo`;

/** A linha das conquistas dia a dia; clicar num dia leva às conquistas dele. */
export function GameClimb({
  achievements,
  onDay,
}: {
  achievements: AchievementView[];
  /** `keyboard` diz se o pedido veio sem ponteiro, para a lista receber o foco. */
  onDay: (key: string, keyboard: boolean) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [plot, width] = useSize<HTMLDivElement>();
  const gradient = useId();
  const climb = useMemo(() => climbDays(achievements), [achievements]);
  const geo = useMemo(() => climbGeometry(climb, width), [climb, width]);
  const marks = useMemo(() => climbMarks(climb, geo.points, width), [climb, geo, width]);
  const [on, setOn] = useState<number | null>(null);
  const [spoken, setSpoken] = useState("");
  const pressed = useRef(false);
  useLit(root);

  const { days, unlocked, total } = climb;
  const { points, end, base, top } = geo;
  const locked = total - unlocked;
  const last = days.length - 1;
  const day = on === null ? undefined : days[on];
  const hot = day ? points[on!] : undefined;
  const dots = days.length > 0 && (end.x - 20) / days.length >= 9;
  const dayAt = (clientX: number) =>
    nearestDay(points, clientX - plot.current!.getBoundingClientRect().left);

  const announce = (k: number) => {
    setOn(k);
    setSpoken(`${formatLongDate(days[k].at)}: ${count(days[k])}, ${share(days[k], total)}`);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const from = on ?? last;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onDay(days[from].key, true);
      return;
    }
    if (e.key === "Escape") return setOn(null);
    const next = {
      ArrowLeft: from - 1,
      ArrowDown: from - 1,
      ArrowRight: from + 1,
      ArrowUp: from + 1,
      Home: 0,
      End: last,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    announce(Math.min(last, Math.max(0, next)));
  };

  const interactive = days.length
    ? {
        role: "application",
        "aria-roledescription": "gráfico",
        tabIndex: 0,
        "aria-label": "Conquistas por dia. Setas andam nos dias, Enter mostra as conquistas.",
        onKeyDown,
        onFocus: () => !pressed.current && announce(on ?? last),
        onBlur: () => {
          setOn(null);
          setSpoken("");
        },
        onPointerDown: () => (pressed.current = true),
        onPointerUp: () => (pressed.current = false),
        onPointerMove: (e: PointerEvent) => setOn(dayAt(e.clientX)),
        onPointerLeave: () => {
          pressed.current = false;
          setOn(null);
        },
        onClick: (e: MouseEvent) => {
          // detail 0: ativação por teclado ou leitor de tela, sem posição de ponteiro
          const keyboard = e.detail === 0;
          const k = keyboard ? (on ?? last) : dayAt(e.clientX);
          if (k !== null) onDay(days[k].key, keyboard);
        },
      }
    : {};

  return (
    <div className="gd-climb" ref={root}>
      <div data-reveal>
        <div
          className={"gd-plot" + (day ? " gd-over" : "")}
          ref={plot}
          style={{ height: CLIMB_HEIGHT }}
          {...interactive}
        >
          <svg width={width} height={CLIMB_HEIGHT} aria-hidden="true">
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop className="gd-stop" offset="0" stopOpacity=".5" />
                <stop className="gd-stop" offset="1" stopOpacity="0" />
              </linearGradient>
            </defs>
            {unlocked > 0 && <path className="gd-goal" d={`M20 ${top}H${width - 20}`} />}
            {geo.line && (
              <path className="gd-area" d={`${geo.line}L${end.x} ${base}L20 ${base}Z`} fill={`url(#${gradient})`} />
            )}
            {geo.rest && <path className="gd-rest" d={geo.rest} />}
            {geo.line && <path className="gd-curve" d={geo.line} pathLength={1} />}
            {points.map(
              (p, i) =>
                (dots || i === on) && (
                  <circle
                    key={days[i].key}
                    className={"gd-dot" + (i === on ? " gd-on" : "")}
                    cx={p.x}
                    cy={p.y}
                    r={i === on ? 6 : 2.6}
                  />
                ),
            )}
            {hot && <path className="gd-thread" d={`M${hot.x} ${hot.y}V${base}`} />}
          </svg>
          {unlocked > 0 && unlocked / total < 0.72 && (
            <span className="gd-goal-label">
              {total} de {total}
            </span>
          )}
          {!days.length && (
            <p className="gd-empty-climb">
              {unlocked ? "Suas conquistas não têm data registrada." : "Sua primeira conquista aparece aqui."}
            </p>
          )}
          {marks.map((m) => (
            <div key={m.index} className="gd-mark" style={{ left: m.x, top: m.y }}>
              <AchievementIcon a={m.a} size={44} />
              <span>{m.label}</span>
            </div>
          ))}
          {day && hot && (
            <div
              className={"gd-pop" + (hot.y > 150 ? " gd-above" : "")}
              style={{ left: Math.min(width - 150, Math.max(150, hot.x)), top: hot.y }}
            >
              <b>{formatLongDate(day.at)}</b>
              <span>
                {count(day)}, {share(day, total)}
              </span>
              <div>
                {day.list.slice(0, TIP_ICONS).map((a) => (
                  <AchievementIcon key={a.id} a={a} size={34} />
                ))}
                {day.list.length > TIP_ICONS && <em>+{day.list.length - TIP_ICONS}</em>}
              </div>
            </div>
          )}
        </div>
        <div className="gd-axis">
          <span>{days.length ? formatLongDate(days[0].at) : ""}</span>
          <span>
            {locked > 0
              ? locked === 1
                ? "falta 1"
                : `faltam ${locked}`
              : days.length > 1
                ? formatLongDate(days[last].at)
                : ""}
          </span>
        </div>
      </div>
      <div className="gd-sr" aria-live="polite">
        {spoken}
      </div>
    </div>
  );
}
