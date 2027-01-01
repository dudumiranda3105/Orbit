import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { Link } from "react-router-dom";
import type { ClosedGame } from "../../lib/services/api";
import { media } from "../../lib/utils/media";
import { canLoop, useLoop } from "../../lib/hooks/useLoop";
import { useSize } from "../../lib/hooks/useSize";
import { BigHole, createBigApi } from "../shared/BigHole";
import { coverCandidates } from "../games/Cover";
import {
  angleFor,
  clampAngle,
  closedCaption,
  frontIndex,
  moreGroups,
  PAGE,
  pageCount,
  pageItems,
  pageRange,
  pageText,
  ringLoops,
  ringStep,
  startIndex,
  wrapIndex,
} from "./homeOrbit";
import { useCoverSrc } from "../games/useCoverSrc";
import "./ClosedRing.css";

/** Graus por pixel arrastado. */
const DRAG = 0.16;
/** Graus por milissegundo do giro automático. */
const SPIN = -0.0052;
/** Acima disso o gesto é arraste, não clique. */
const CLICK_SLOP = 6;
/** Graus que o anel torce ao ser sugado e ao nascer. */
const TWIST = 150;
/** Tempo para um grupo sair do buraco negro e para ser puxado de volta, em ms. */
const BORN = 1500;
const SUCKED = 760;
/** Acima disso não cabe uma bolinha por grupo. */
const MAX_DOTS = 12;

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (v: number) => 1 - (1 - v) ** 3;

function Face({ game }: { game: ClosedGame }) {
  const { src, onError } = useCoverSrc(game);
  return src ? (
    <img src={media(src)} alt="" draggable={false} loading="lazy" onError={onError} />
  ) : (
    <span className="cr-initial" aria-hidden="true">
      {game.name[0]}
    </span>
  );
}

/** A curva do horizonte no alto da seção. */
function Horizon() {
  // Ids próprios: outro SVG da página não pode pegar estes gradientes.
  const id = "cr" + useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg className="cr-hz" viewBox="0 0 1600 150" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id + "rim"}>
          <stop offset="0" stopColor="var(--accent-text)" stopOpacity="0" />
          <stop offset=".5" stopColor="var(--accent-text)" />
          <stop offset="1" stopColor="var(--accent-text)" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={id + "air"} cx=".5" cy="0" r="1">
          <stop offset="0" stopColor="var(--accent-text)" stopOpacity=".17" />
          <stop offset="1" stopColor="var(--accent-text)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d="M0 62Q800 -26 1600 62V150H0Z" fill={`url(#${id}air)`} />
      <path className="cr-limb" d="M0 62Q800 -26 1600 62" stroke={`url(#${id}rim)`} />
    </svg>
  );
}

/** Os grupos de órbitas fechadas: um de cada vez gira em volta do buraco negro. */
function Ring({ games }: { games: ClosedGame[] }) {
  const total = games.length;
  const pages = pageCount(total);
  const [page, setPage] = useState(0);
  const list = pageItems(games, page);
  const n = list.length;
  const step = ringStep(n);
  const loop = ringLoops(n);
  const [stage, width] = useSize<HTMLDivElement>();
  const area = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const hole = useRef(createBigApi());
  const [front, setFront] = useState(() => startIndex(n));
  /** Verdadeiro enquanto o grupo antigo é puxado para dentro. */
  const [busy, setBusy] = useState(false);
  const state = useRef({
    angle: -startIndex(n) * step,
    speed: 0,
    target: null as number | null,
    drag: false,
    captured: false,
    x: 0,
    moved: 0,
    hover: false,
    focus: false,
    /** Mouse no centro: o disco gira mais rápido. */
    hot: false,
    /** Quanto do grupo já saiu do buraco (0 a 1) e para onde vai: 1 nasce, -1 é sugado. */
    out: canLoop() ? 0 : 1,
    dir: 1,
    next: 0,
    born: 0,
    flashed: false,
  });
  const cardWidth = Math.max(92, Math.min(124, width * 0.1));
  const radius = Math.min(470, width * 0.38) * Math.min(1, 0.6 + (0.4 * n) / 14);
  const shadow = Math.min(158, width * 0.13);

  /** Quanto o anel está torcido pela troca: gira para dentro ao sumir e segue ao nascer. */
  const twist = () => state.current.dir * TWIST * (1 - easeOut(state.current.out));

  const draw = () => {
    const s = state.current;
    const el = ring.current;
    if (!el) return;
    const angle = s.angle + twist();
    el.style.transform = `rotateY(${angle}deg)`;
    Array.from(el.children).forEach((child, i) => {
      const depth = Math.cos(((i * step + angle) * Math.PI) / 180);
      const style = (child as HTMLElement).style;
      style.setProperty("--l", String(0.26 + 0.74 * ((depth + 1) / 2) ** 1.5));
      style.setProperty("--o", String(easeOut(clamp(s.out * 1.6 - (i / n) * 0.6))));
    });
    setFront(frontIndex(angle, step, n));
  };
  useLayoutEffect(draw);

  /** Põe o grupo `p` no anel, na posição inicial. */
  const enter = (p: number) => {
    const count = pageItems(games, p).length;
    Object.assign(state.current, {
      angle: -startIndex(count) * ringStep(count),
      speed: 0,
      target: null,
    });
    setFront(startIndex(count));
    setPage(p);
  };

  // A capa que tinha o foco sai com o grupo dela, sem avisar que perdeu o foco.
  useLayoutEffect(() => {
    if (!area.current?.contains(document.activeElement)) state.current.focus = false;
  }, [page]);

  // Deixa as próximas capas prontas, para a troca não mostrar cartões vazios.
  useEffect(() => {
    if (pages < 2) return;
    for (const g of pageItems(games, (page + 1) % pages)) {
      const src = media(coverCandidates(g)[0]);
      if (src) new Image().src = src;
    }
  }, [games, page, pages]);

  /** Puxa o anel para dentro do buraco negro e solta o grupo `p`, mesmo no meio de outra troca. */
  const showPage = (p: number) => {
    const s = state.current;
    if (pages < 2 || (p === page && s.dir > 0)) return;
    s.next = p;
    if (!canLoop()) return enter(p);
    if (s.dir > 0) {
      // Inverte o sentido sem o anel pular.
      const before = twist();
      s.dir = -1;
      s.angle += before - twist();
    }
    s.target = null;
    s.speed = 0;
    setBusy(true);
  };
  const showNext = () => {
    const s = state.current;
    showPage(((s.dir < 0 ? s.next : page) + 1) % pages);
  };

  useLoop(stage, (dt, now) => {
    const s = state.current;
    const before = s.angle + twist();
    s.born ||= now;
    if (!s.flashed && now - s.born > 350) {
      s.flashed = true;
      hole.current.flash(1);
    }
    if (now - s.born > 200) s.out = clamp(s.out + (s.dir * dt) / (s.dir > 0 ? BORN : SUCKED));
    if (s.dir < 0 && s.out === 0) {
      s.dir = 1;
      enter(s.next);
      setBusy(false);
      hole.current.flash(1.3);
      return;
    }
    if (s.target !== null) {
      const d = s.target - s.angle;
      s.angle += d * (1 - Math.exp(-dt / 170));
      if (Math.abs(d) < 0.05) {
        s.angle = s.target;
        if (!s.hover) s.target = null;
      }
    } else if (!s.drag) {
      s.speed *= Math.exp(-dt / 700);
      const still = !loop || s.hover || s.focus || s.out < 1;
      s.angle += s.speed * dt + (still ? 0 : dt * SPIN);
      const limit = clampAngle(s.angle, step, n);
      if (limit !== s.angle) {
        s.target = limit;
        s.speed = 0;
      }
    }
    draw();
    const speed = dt ? Math.abs((s.angle + twist() - before) / dt) * 40 : 0;
    hole.current.spin = Math.max(s.hot ? 2.5 : 0, speed > 0.4 ? speed : 0);
  });

  /** Leva o anel até o ângulo; sem movimento, vai direto. */
  const turn = (angle: number) => {
    const s = state.current;
    s.speed = 0;
    if (!canLoop()) {
      s.angle = angle;
      s.target = null;
      draw();
    } else s.target = angle;
  };
  const go = (i: number) => {
    hole.current.flash(0.8);
    turn(angleFor(i, state.current.angle, step, n));
  };

  const release = () => {
    const s = state.current;
    if (!s.drag) return;
    s.drag = false;
    const limit = clampAngle(s.angle, step, n);
    if (limit !== s.angle) turn(limit);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    Object.assign(state.current, {
      drag: true,
      captured: false,
      x: e.clientX,
      moved: 0,
      speed: 0,
      target: null,
    });
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = state.current;
    if (!s.drag) return;
    const d = e.clientX - s.x;
    s.x = e.clientX;
    s.moved += Math.abs(d);
    // Além das pontas do leque o arraste fica pesado.
    const weight = clampAngle(s.angle, step, n) === s.angle ? 1 : 0.3;
    s.angle += d * DRAG * weight;
    s.speed = (d * DRAG * weight) / 16;
    // A captura só começa depois de um arraste de verdade, para o clique chegar à capa.
    if (!s.captured && s.moved > CLICK_SLOP) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      s.captured = true;
    }
    if (!canLoop()) draw();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const s = state.current;
    s.moved = 0;
    // No botão do centro as setas não mexem nas capas.
    if ((e.target as Element).closest(".cr-core")) return;
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = wrapIndex(frontIndex(s.target ?? s.angle, step, n) + dir, n);
    (ring.current?.children[next] as HTMLElement | undefined)?.focus({ preventScroll: true });
    go(next);
  };

  // O foco pelo teclado pausa o giro, para o que está focado não fugir.
  const onFocus = (e: FocusEvent) => {
    if (e.target.matches(":focus-visible")) state.current.focus = true;
  };
  const onBlur = (e: FocusEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget)) state.current.focus = false;
  };

  const index = Math.min(front, n - 1);
  const current = list[index];
  const { from, to } = pageRange(page, total);
  const more = moreGroups(page, total);
  const label = total === 1 ? "órbita fechada" : "órbitas fechadas";
  return (
    <section className="cr-sec" aria-label="Órbitas fechadas">
      <Horizon />
      {/* O mouse na legenda também pausa o giro, para o nome não mudar antes do clique. */}
      <div
        ref={area}
        onPointerEnter={() => (state.current.hover = true)}
        onPointerLeave={() => (state.current.hover = false)}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        <div
          className="cr-stage"
          ref={stage}
          style={{ "--cw": cardWidth + "px" } as CSSProperties}
          onPointerLeave={() => {
            if (!state.current.captured) release();
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={release}
          onPointerCancel={release}
          // A captura implícita de uma capa também dispara este evento, subindo até aqui.
          onLostPointerCapture={(e) => e.target === e.currentTarget && release()}
          onKeyDown={onKeyDown}
        >
          <div className="cr-tilt">
            <div className="cr-hole">
              <BigHole shadow={shadow} inc={0.17} outer={7} roll={0.1} api={hole} />
              {pages > 1 ? (
                <button
                  type="button"
                  className="cr-core"
                  style={{ width: shadow * 2, height: shadow * 2 }}
                  aria-label={`${total} ${label}, mostrando de ${from} a ${to}. ${more}`}
                  onClick={() => state.current.moved < CLICK_SLOP && showNext()}
                  onPointerEnter={() => (state.current.hot = true)}
                  onPointerLeave={() => (state.current.hot = false)}
                >
                  <span className="cr-num">
                    <b>{total}</b>
                    <span>{label}</span>
                    <em>{more}</em>
                  </span>
                </button>
              ) : (
                <p>
                  <b>{total}</b>
                  <span>{label}</span>
                </p>
              )}
            </div>
            <div className="cr-ring" ref={ring}>
              {list.map((g, i) => (
                <button
                  type="button"
                  key={g.id}
                  aria-label={g.name}
                  aria-current={i === index || undefined}
                  className={i === index ? "on" : ""}
                  // `--o` afasta a capa do buraco enquanto o grupo nasce.
                  style={{
                    transform: `translate(-50%,-50%) rotateY(${i * step}deg) translateZ(calc(${radius}px * var(--o, 1))) scale(var(--o, 1))`,
                  }}
                  onClick={() => state.current.moved < CLICK_SLOP && go(i)}
                  onFocus={(e) => e.currentTarget.matches(":focus-visible") && go(i)}
                >
                  <Face game={g} />
                </button>
              ))}
            </div>
          </div>
        </div>
        <p className={"cr-cap" + (busy ? " off" : "")} key={page + "-" + index}>
          <Link to={"/jogo/" + current.id}>{current.name}</Link>
          <span>
            {closedCaption(current.closedAt, current.total, current.minutes, Date.now() / 1000)}
          </span>
        </p>
      </div>
      {pages > 1 && (
        <nav className="cr-nav" aria-label="Grupos de órbitas fechadas">
          {pages <= MAX_DOTS && (
            <span className="cr-dots">
              {Array.from({ length: pages }, (_, i) => (
                <button
                  type="button"
                  key={i}
                  aria-label={`De ${i * PAGE + 1} a ${pageRange(i, total).to}`}
                  aria-current={i === page || undefined}
                  onClick={() => showPage(i)}
                />
              ))}
            </span>
          )}
          <span aria-live="polite">{pageText(page, total)}</span>
        </nav>
      )}
    </section>
  );
}

export function ClosedRing({ games }: { games: ClosedGame[] }) {
  if (!games.length) return null;
  // Outra quantidade de jogos recomeça do primeiro grupo.
  return <Ring key={games.length} games={games} />;
}
