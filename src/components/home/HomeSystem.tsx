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
import { Link, useNavigate } from "react-router-dom";
import { useMutationState } from "@tanstack/react-query";
import type { GameCard } from "../../lib/services/api";
import { formatHours } from "../../lib/utils/format";
import { background, media } from "../../lib/utils/media";
import { playKey, useGamePlay } from "../../lib/hooks/useGamePlay";
import { canLoop, useLoop } from "../../lib/hooks/useLoop";
import { useSize } from "../../lib/hooks/useSize";
import { useAccentKey } from "../../lib/hooks/useAccentKey";
import { cssRgb } from "../../ui/webgl/blackHoleGl";
import { Button, DownloadSimple, Play } from "../../ui";
import { BigHole, createBigApi } from "../shared/BigHole";
import {
  layoutSystem,
  pickPlanets,
  playedWhen,
  progressLine,
  type PlacedPlanet,
  type Planet,
} from "./homeOrbit";
import { starRoute } from "./starRoute";
import {
  createSystemBrush,
  createSystemSky,
  drawSystemSky,
  planetPosition,
  showGame,
  type PlanetSpot,
  type SystemBrush,
} from "./systemSky";
import { useCoverSrc } from "../games/useCoverSrc";
import { loadGameIcon, useGameIcon } from "../games/useGameIcon";
import "./HomeSystem.css";

/** Parada do mouse antes de trocar o jogo do centro. */
const HOVER_DELAY = 140;
/** A espera do `hs-born` (HomeSystem.css) mais o tempo em que a curva chega a 90%. */
const CORE_BIRTH = 320 + 250;

/** O miolo do buraco negro: o ícone do jogo ou, sem um que preste, a capa. */
function Core({ game, on }: { game: GameCard; on: boolean }) {
  const icon = useGameIcon(game.icon);
  const cover = useCoverSrc(game);
  return (
    <span className={(on ? "in" : "out") + (icon ? " " + icon.kind : "")}>
      {icon?.kind === "own" && (
        <img className="glow" crossOrigin="anonymous" src={icon.src} alt="" />
      )}
      {icon && icon.kind !== "cap" && <img crossOrigin="anonymous" src={icon.src} alt="" />}
      {icon?.kind === "cap" &&
        (cover.src ? (
          <img src={media(cover.src)} alt="" onError={cover.onError} />
        ) : (
          <span className="hs-initial">{game.name[0]}</span>
        ))}
    </span>
  );
}

function Info({ game: g, style }: { game: GameCard; style: CSSProperties }) {
  const { install, available, play } = useGamePlay(g);
  // Pendente e erro vêm do cache, por jogo: trocar de planeta não os perde.
  const states = useMutationState({
    filters: { mutationKey: playKey(g.id), exact: true },
    select: (mutation) => mutation.state,
  });
  const last = states[states.length - 1];
  const played = [
    g.minutes > 0 ? formatHours(g.minutes) : "",
    g.lastPlayed !== null ? playedWhen(g.lastPlayed, Date.now() / 1000) : "",
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="hs-info" key={g.id} style={style}>
      <h3>
        <Link to={"/jogo/" + g.id}>{g.name}</Link>
      </h3>
      <p>{progressLine(g.unlocked, g.total)}</p>
      {played && <p>{played}</p>}
      {available && (
        <Button
          size="sm"
          variant="accent"
          disabled={last?.status === "pending"}
          onClick={() => play.mutate()}
        >
          {install ? <DownloadSimple size={14} /> : <Play size={14} weight="fill" />}
          {install ? "Instalar" : "Jogar"}
        </Button>
      )}
      {last?.error && <p role="alert">{String(last.error)}</p>}
    </div>
  );
}

function PlanetButton({
  planet: { game: g, s },
  selected,
  setRef,
  onSelect,
  onHover,
  onLeave,
  onOpen,
  onCover,
}: {
  planet: PlacedPlanet;
  selected: boolean;
  setRef: (el: HTMLButtonElement | null) => void;
  onSelect: (id: number, byKeyboard?: boolean) => void;
  onHover: (id: number) => void;
  onLeave: () => void;
  onOpen: (id: number) => void;
  onCover: (id: number, src: string) => void;
}) {
  const { src, onError } = useCoverSrc(g);
  const progress = g.total ? g.unlocked / g.total : 0;

  return (
    <button
      type="button"
      ref={setRef}
      className={"hs-pl" + (selected ? " on" : "")}
      aria-pressed={selected}
      style={{ width: s, height: s }}
      // `detail` 0 é Enter ou Espaço.
      onClick={(e) => onSelect(g.id, e.detail === 0)}
      onDoubleClick={() => onOpen(g.id)}
      onFocus={() => onSelect(g.id)}
      onMouseEnter={() => onHover(g.id)}
      onMouseLeave={onLeave}
    >
      <span className="hs-ball">
        {src ? (
          <img src={media(src)} alt="" onError={onError} onLoad={() => onCover(g.id, src)} />
        ) : (
          <span className="hs-initial" aria-hidden="true">
            {g.name[0]}
          </span>
        )}
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="48" />
          {progress > 0 && (
            <circle
              className="hs-progress"
              cx="50"
              cy="50"
              r="48"
              pathLength={100}
              strokeDasharray={`${progress * 100} 101`}
            />
          )}
        </svg>
      </span>
      <span className="hs-name">{g.name}</span>
    </button>
  );
}

/**
 * O instante em que a seção apareceu na tela, para a entrada; `null` até lá.
 * Sem movimento, já vale desde o começo.
 */
function useBorn(ref: RefObject<Element | null>) {
  const [born, setBorn] = useState<number | null>(() => (canLoop() ? null : 0));
  useEffect(() => {
    if (born !== null || !ref.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && setBorn(performance.now()),
      { threshold: 0.2 },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, born]);
  return born;
}

/** O jogo escolhido e o anterior, que ainda está sendo sugado pelo buraco. */
function useSelection(planets: Planet[]) {
  const [[selected, before], setPair] = useState<[number, number | null]>([
    planets[0].game.id,
    null,
  ]);
  const shownAt = useRef(0);
  // Só é sugado o jogo que terminou de nascer; numa troca rápida, segue saindo o de antes.
  const select = useCallback((id: number) => {
    const born = performance.now() - shownAt.current >= CORE_BIRTH;
    setPair((pair) => (pair[0] === id ? pair : [id, born ? pair[0] : pair[1]]));
  }, []);
  const gameOf = (id: number | null) => planets.find((p) => p.game.id === id)?.game;
  const current = gameOf(selected) ?? planets[0].game;
  if (current.id !== selected) setPair([current.id, null]);
  const previous = before === current.id ? undefined : gameOf(before);
  useLayoutEffect(() => {
    shownAt.current = performance.now();
  }, [current.id]);
  return { current, previous, select };
}

function System({ planets }: { planets: Planet[] }) {
  const [ref, width] = useSize<HTMLElement>();
  const sys = useMemo(() => layoutSystem(planets, width), [planets, width]);
  const { current, previous, select: setSelected } = useSelection(planets);

  const [covers, setCovers] = useState<Record<number, string>>({});
  const onCover = useCallback(
    (id: number, src: string) =>
      setCovers((all) => (all[id] === src ? all : { ...all, [id]: src })),
    [],
  );

  // Pelo teclado, o foco segue para o centro, depois que ele mostra o jogo escolhido.
  const dock = useRef<HTMLDivElement>(null);
  const [toFocus, setToFocus] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (toFocus !== current.id) return;
    const target =
      dock.current?.querySelector<HTMLElement>("button:not(:disabled)") ??
      dock.current?.querySelector("a");
    target?.focus({ preventScroll: true });
    setToFocus(null);
  }, [toFocus, current.id]);

  const navigate = useNavigate();
  const timer = useRef<number | undefined>(undefined);
  const cancelHover = () => window.clearTimeout(timer.current);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const select = (id: number, byKeyboard = false) => {
    cancelHover();
    setSelected(id);
    if (byKeyboard) setToFocus(id);
  };
  const hover = (id: number) => {
    cancelHover();
    timer.current = window.setTimeout(() => setSelected(id), HOVER_DELAY);
  };

  const born = useBorn(ref);
  useEffect(() => {
    if (born === null) return;
    for (const { game } of planets) {
      const src = media(game.icon);
      if (src) void loadGameIcon(src);
    }
  }, [born, planets]);

  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const canvas = useRef<HTMLCanvasElement>(null);
  const brush = useRef<SystemBrush | null>(null);
  const sky = useRef(createSystemSky());
  const spots = useRef(new Map<number, PlanetSpot>());
  const hole = useRef(createBigApi());

  const accentKey = useAccentKey();
  useLayoutEffect(() => {
    if (!canvas.current) return;
    const color = getComputedStyle(document.documentElement).getPropertyValue("--accent-text");
    brush.current = createSystemBrush(canvas.current, width, sys.height, cssRgb(color));
  }, [width, sys.height, accentKey]);

  // Posiciona os planetas e pinta o céu direto no DOM, sem renderizar a cada quadro.
  const place = (t: number) => {
    const still = !canLoop();
    sys.planets.forEach((planet, i) => {
      const spot = planetPosition(sys, planet, i, { t, born, still });
      spots.current.set(planet.game.id, spot);
      const el = buttons.current.get(planet.game.id);
      if (!el) return;
      const half = spot.s / 2;
      el.style.transform = `translate3d(${spot.x - half}px,${spot.y - half}px,0) scale(${spot.scale})`;
      el.style.opacity = String(spot.alpha);
    });
    if (!brush.current) return;
    drawSystemSky(brush.current, sky.current, {
      sys,
      width,
      t,
      born,
      still,
      target: spots.current.get(current.id),
      onFlash: () => hole.current.flash(1),
    });
  };
  // Antes de pintar: senão um quadro liga a linha do jogo anterior ao planeta novo.
  useLayoutEffect(() => {
    if (born === null) return;
    showGame(sky.current, {
      sys,
      width,
      game: current,
      path: starRoute(sys, width, current.id),
      now: performance.now(),
      born,
      still: !canLoop(),
      spot: (id) => spots.current.get(id),
    });
  }, [sys, born, current.id, current.total, current.unlocked]);

  useLayoutEffect(() => place(performance.now()));
  useLoop(ref, (_dt, now) => place(now));

  // O mouse inclina o buraco negro do centro.
  const tilt = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    hole.current.tx = ((e.clientX - box.x) / box.width - 0.3) * 0.8;
    hole.current.ty = ((e.clientY - box.y) / box.height - 0.5) * 1.2;
  };
  const untilt = () => {
    hole.current.tx = hole.current.ty = 0;
  };

  const { x0, cx, cy, R } = sys;
  const month = planets.filter((p) => p.band < 3).length;
  return (
    <section
      className="hs-sys"
      ref={ref}
      style={{ height: sys.height }}
      onPointerMove={tilt}
      onPointerLeave={untilt}
    >
      <div className="hs-art" key={current.id} style={background(covers[current.id])} />
      <canvas ref={canvas} className="hs-cv" aria-hidden="true" />
      <div className="hs-title" style={{ left: x0 }}>
        <h2>
          {month ? `${month} ${month === 1 ? "jogo" : "jogos"} em órbita neste mês` : "Seu sistema"}
        </h2>
        <p>
          Perto é recente, grande é muita hora. As estrelas são as conquistas do jogo escolhido: as
          acesas são suas.
        </p>
      </div>
      {sys.bands.map((b) => (
        <span
          key={b.label}
          className="hs-band"
          style={{ left: b.left, top: b.top, "--k": b.index } as CSSProperties}
        >
          {b.label}
        </span>
      ))}
      <div
        className="hs-core"
        style={{ left: cx - R, top: cy - R, width: R * 2, height: R * 2 }}
        aria-hidden="true"
      >
        {[previous, current].map(
          (game) => game && <Core key={game.id} game={game} on={game === current} />,
        )}
      </div>
      <div className="hs-hole" style={{ left: cx, top: cy }}>
        <BigHole shadow={R} inc={0.2} outer={7.2} roll={-0.2} hollow api={hole} />
      </div>
      <div ref={dock}>
        <Info game={current} style={{ left: cx, top: cy + R * 1.37 }} />
      </div>
      {sys.planets.map((p) => (
        <PlanetButton
          key={p.game.id}
          planet={p}
          selected={p.game.id === current.id}
          setRef={(el) => {
            if (el) buttons.current.set(p.game.id, el);
            else buttons.current.delete(p.game.id);
          }}
          onSelect={select}
          onHover={hover}
          onLeave={cancelHover}
          onOpen={(id) => navigate("/jogo/" + id)}
          onCover={onCover}
        />
      ))}
    </section>
  );
}

export function HomeSystem({ games }: { games: GameCard[] }) {
  const planets = useMemo(() => pickPlanets(games, Date.now() / 1000), [games]);
  return planets.length ? <System planets={planets} /> : null;
}
