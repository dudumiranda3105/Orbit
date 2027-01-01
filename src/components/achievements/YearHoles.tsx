import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { formatCount } from "../../lib/utils/format";
import { canLoop, useLoop } from "../../lib/hooks/useLoop";
import { useSize } from "../../lib/hooks/useSize";
import { useAccentKey } from "../../lib/hooks/useAccentKey";
import { CaretDown } from "../../ui";
import { createHoleRenderer, cssRgb, type HoleColors, type HoleRenderer } from "../../ui/webgl/blackHoleGl";
import { easeInOut } from "../../ui/foundation/motion";
import { RECENT } from "./achievementYear";
import {
  ACTIVE_RADIUS,
  BACK_Y,
  FRONT_Y,
  itemLayout,
  nearest,
  radiusX,
  RY,
  STAGE_HEIGHT,
  stepFor,
  TURN_MS,
  WARP,
  wrapItem,
} from "./yearOrbit";
import "./YearHoles.css";

export interface HoleApi {
  flash(year: number): void;
}

const MAX_CANVAS = 8192;
/** Acima disso o gesto é arraste, não clique. */
const CLICK_SLOP = 6;
/** Inércia ao soltar, em ms de movimento, e quantos itens ela pode levar além. */
const INERTIA_MS = 150;
const INERTIA_ITEMS = 2;
/** Parado há mais que isso antes de soltar não tem inércia. */
const STILL_MS = 100;
/** Teto do arraste por item: com poucos períodos o cursor anda menos que o buraco. */
const DRAG_MAX = 220;
/** A quantidade some na metade de trás, onde cai sobre os buracos da frente (profundidade 0 a 1). */
const QTY_GONE = 0.1;
const QTY_FULL = 0.4;
/** Quanto os buracos aceleram enquanto a órbita gira. */
const TURN_SPIN = 3;

interface State {
  r: number;
  t: number;
  flash: number;
  over: boolean;
  hover: number;
  speed: number;
  mx: number;
  my: number;
  tx: number;
  ty: number;
}

interface Drag {
  id: number;
  x: number;
  from: number;
  moved: boolean;
  lastX: number;
  lastAt: number;
  /** px por ms. */
  speed: number;
}

const colors = (): HoleColors => {
  const root = document.documentElement;
  return {
    col: cssRgb(getComputedStyle(root).getPropertyValue("--accent-text")),
    hot: [1, 1, 1],
  };
};

const clampUnit = (v: number) => Math.max(-1, Math.min(1, v));

export function YearHoles({
  years,
  active,
  onSelect,
  api,
}: {
  years: { year: number; count: number }[];
  active: number;
  onSelect: (year: number) => void;
  api: RefObject<HoleApi | null>;
}) {
  const [track, width] = useSize<HTMLDivElement>();
  const renderer = useRef<HoleRenderer | null>(null);
  const states = useRef(new Map<number, State>());
  const last = useRef(0);
  const [supported, setSupported] = useState(true);
  const accentKey = useAccentKey();
  // Ids próprios: outro SVG da página não pode pegar estes gradientes.
  const id = "yh" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const n = years.length;
  const max = Math.max(...years.map((y) => y.count), 1);
  const size = (count: number) => 27 + 13 * Math.sqrt(count / max);
  const activeIndex = Math.max(0, years.findIndex((y) => y.year === active));
  const live = useRef({ years, active, size, width });
  live.current = { years, active, size, width };

  /** Índice (contínuo) de quem está na frente. */
  const pos = useRef(activeIndex);
  const placed = useRef(NaN);
  const turn = useRef<{ from: number; to: number; start: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const seen = useRef({ list: "", active });

  const stateOf = useCallback((year: number, index: number) => {
    let state = states.current.get(year);
    if (!state) {
      state = {
        r: 0,
        t: index * 7.3,
        flash: 0,
        over: false,
        hover: 0,
        speed: 0.4,
        mx: 0,
        my: 0,
        tx: 0,
        ty: 0,
      };
      states.current.set(year, state);
    }
    return state;
  }, []);

  const layout = (i: number) => {
    const { years, size, width } = live.current;
    return itemLayout(i, pos.current, years.length, width, size(years[i].count));
  };

  const button = (year: number) =>
    track.current?.querySelector<HTMLButtonElement>(`button[data-year="${year}"]`);

  /** Põe os botões na órbita, direto no DOM para o giro não renderizar o React. */
  const place = (incoming?: EventTarget | null) => {
    placed.current = pos.current;
    live.current.years.forEach(({ year }, i) => {
      const el = button(year);
      if (!el) return;
      const { x, y, f, fade, r } = layout(i);
      // O focado (ou o que está recebendo o foco) não some: o navegador tiraria o foco dele.
      const focus = el === document.activeElement || el === incoming;
      el.style.visibility = fade === 0 && !focus ? "hidden" : "";
      el.style.pointerEvents = fade === 0 ? "none" : "";
      el.style.zIndex = String(Math.round(f * 100) + 1);
      el.style.transform = `translate(${x}px, ${y - r}px) translateX(-50%)`;
      // O rótulo fica a 8 + 0,8 r abaixo do centro do buraco.
      el.style.paddingTop = 8 + r * 1.8 + "px";
      el.style.setProperty("--r", r + "px");
      el.style.setProperty("--fade", String(fade));
      const label = el.firstElementChild as HTMLElement;
      label.style.transform = `scale(${0.86 + 0.14 * f})`;
      label.style.opacity = String((0.7 + 0.3 * f) * fade);
      const q = Math.max(0, Math.min(1, (f - QTY_GONE) / (QTY_FULL - QTY_GONE)));
      (label.lastElementChild as HTMLElement).style.opacity = String(q * q * (3 - 2 * q));
    });
  };

  const draw = (dt: number) => {
    if (!renderer.current) return;
    const still = !canLoop();
    const k = still ? 1 : 1 - Math.exp(-dt / 190);
    const spin = turn.current || drag.current?.moved ? TURN_SPIN : 0;
    const holes = live.current.years.map(({ year }, i) => {
      const h = stateOf(year, i);
      const { x, y, f, fade, near, r } = layout(i);
      h.hover += ((h.over ? 1 : 0) - h.hover) * k;
      h.r = r + (fade > 0 && year !== live.current.active ? 5 * h.hover * (1 - near) : 0);
      h.flash *= still ? 0 : Math.exp(-dt / 360);
      h.mx += (h.tx - h.mx) * k;
      h.my += (h.ty - h.my) * k;
      h.speed += ((near > 0.5 ? 1 : h.over ? 1.5 : 0.4) + spin + h.flash * 5 - h.speed) * k;
      h.t += still ? 0 : (dt / 1000) * h.speed;
      return {
        f,
        x,
        y,
        r: h.r,
        t: h.t,
        on: Math.max(near, h.hover * 0.8),
        flash: h.flash,
        inc: 0.2 + Math.sin(h.t * 0.35 + i) * 0.05 + h.my * 0.42,
        yaw: h.mx * 0.7,
      };
    });
    // Do fundo para a frente.
    renderer.current.draw(holes.sort((a, b) => a.f - b.f));
  };
  const drawRef = useRef(draw);
  drawRef.current = draw;

  const repaint = useCallback(() => {
    last.current = 0;
    drawRef.current(0);
  }, []);

  /** Gira pela volta mais curta até o item `i`; sem movimento, vai direto. */
  const turnTo = (i: number) => {
    const to = nearest(pos.current, i, live.current.years.length);
    if (!canLoop()) {
      pos.current = to;
      turn.current = null;
      place();
      repaint();
    } else turn.current = { from: pos.current, to, start: performance.now() };
  };

  const select = (i: number) => {
    const { year } = live.current.years[i];
    if (year !== live.current.active) onSelect(year);
  };

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    // Canvas novo a cada montagem: o contexto liberado não volta no mesmo elemento.
    const canvas = document.createElement("canvas");
    canvas.className = "yh-cv";
    canvas.setAttribute("aria-hidden", "true");
    el.querySelector(".yh-orbit")!.after(canvas);
    renderer.current = createHoleRenderer(canvas, colors(), repaint);
    setSupported(!!renderer.current);
    api.current = {
      flash: (year) => {
        if (!live.current.years.some((y) => y.year === year)) return;
        const state = states.current.get(year);
        if (state) state.flash = 1;
      },
    };
    return () => {
      renderer.current?.dispose();
      renderer.current = null;
      canvas.remove();
      api.current = null;
    };
  }, [api, repaint, track]);

  // Roda depois da criação do canvas e a cada largura nova.
  useEffect(() => {
    const dpr = Math.max(2, Math.min(3, (window.devicePixelRatio || 1) * 1.5));
    renderer.current?.resize(width, STAGE_HEIGHT, Math.min(dpr, MAX_CANVAS / Math.max(1, width)));
    repaint();
  }, [width, repaint]);

  useEffect(() => {
    renderer.current?.setColors(colors());
    repaint();
  }, [accentKey, repaint]);

  const list = years.map((y) => y.year).join();
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = { list, active };
    if (before.list !== list) {
      // Outra lista: vai direto ao lugar.
      pos.current = activeIndex;
      turn.current = null;
      drag.current = null;
      track.current?.classList.remove("drag");
      // Ano que saiu não decai mais e prenderia o laço acelerado.
      for (const year of states.current.keys())
        if (!years.some((y) => y.year === year)) states.current.delete(year);
    } else if (before.active !== active) return turnTo(activeIndex);
    place();
    if (!canLoop()) repaint();
  }, [list, active, width]);
  // As quantidades mudam o tamanho dos buracos sem mudar a lista.
  useLayoutEffect(() => {
    place();
    if (!canLoop()) repaint();
  }, [years]);

  useLoop(track, (_, now) => {
    const moving = !!turn.current || !!drag.current?.moved;
    const busy =
      moving ||
      placed.current !== pos.current ||
      [...states.current.values()].some(
        (h) => h.over || h.flash > 0.02 || Math.abs(h.hover - (h.over ? 1 : 0)) > 0.02,
      );
    const elapsed = now - last.current;
    if (last.current && elapsed < (busy ? 15 : 31)) return;
    const spin = turn.current;
    if (spin) {
      const t = Math.max(0, Math.min(1, (now - spin.start) / TURN_MS));
      pos.current = spin.from + (spin.to - spin.from) * easeInOut(t);
      if (t === 1) turn.current = null;
    }
    if (placed.current !== pos.current) place();
    draw(last.current ? Math.min(60, elapsed) : 16);
    last.current = now;
  });

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || drag.current) return;
    dragged.current = false;
    const now = performance.now();
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      from: pos.current,
      moved: false,
      lastX: e.clientX,
      lastAt: now,
      speed: 0,
    };
  };
  /** px de arraste por item, para a frente acompanhar o cursor, até o teto. */
  const pxPerItem = () => Math.min(DRAG_MAX, radiusX(width) * (1 - 2 * WARP) * stepFor(n, width));
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x) <= CLICK_SLOP) return;
      // A captura só começa depois de um arraste de verdade, para o clique chegar ao ano.
      e.currentTarget.setPointerCapture?.(d.id);
      e.currentTarget.classList.add("drag");
      d.moved = dragged.current = true;
      d.from = pos.current;
      turn.current = null;
    }
    const now = performance.now();
    d.speed = (e.clientX - d.lastX) / Math.max(16, now - d.lastAt);
    d.lastX = e.clientX;
    d.lastAt = now;
    pos.current = d.from - (e.clientX - d.x) / pxPerItem();
    if (!canLoop()) {
      place();
      repaint();
    }
  };
  const endDrag = (e: PointerEvent, cancelled: boolean) => {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    drag.current = null;
    track.current?.classList.remove("drag");
    if (!d.moved) return;
    if (cancelled) return turnTo(activeIndex);
    const speed = performance.now() - d.lastAt > STILL_MS ? 0 : d.speed;
    const here = Math.round(pos.current);
    const thrown = Math.round(pos.current - (speed * INERTIA_MS) / pxPerItem());
    // Além de meia volta a órbita giraria ao contrário.
    const reach = Math.min(INERTIA_ITEMS, Math.floor((n - 1) / 2));
    const to = wrapItem(Math.max(here - reach, Math.min(here + reach, thrown)), n);
    const focused = years.findIndex(({ year }) => button(year) === document.activeElement);
    const lost = focused >= 0 && layout(focused).fade === 0;
    turnTo(to);
    const front = button(years[to].year);
    if (lost && front) {
      front.style.visibility = "";
      front.focus({ preventScroll: true });
    }
    select(to);
  };
  /** O clique que encerra um arraste não escolhe nada. */
  const onClickCapture = (e: MouseEvent) => {
    if (dragged.current) e.stopPropagation();
    dragged.current = false;
  };

  const step = (dir: number) => wrapItem(activeIndex + dir, n);
  const onKeyDown = (e: KeyboardEvent) => {
    dragged.current = false;
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = step(dir);
    if ((e.target as Element).closest("button[data-year]")) {
      const el = button(years[next].year);
      if (el) el.style.visibility = "";
      el?.focus({ preventScroll: true });
    }
    select(next);
  };

  const hover = (year: number) => (e: PointerEvent<HTMLButtonElement>) => {
    const h = stateOf(year, years.findIndex((y) => y.year === year));
    const rect = e.currentTarget.getBoundingClientRect();
    // O centro do buraco fica `r` abaixo do topo do botão.
    h.over = true;
    h.tx = clampUnit((e.clientX - rect.x - rect.width / 2) / 50);
    h.ty = clampUnit((e.clientY - rect.y - h.r) / 58);
  };
  const leave = (year: number) => () => {
    const h = states.current.get(year);
    if (!h) return;
    h.over = false;
    h.tx = h.ty = 0;
  };

  const rx = radiusX(width);
  return (
    <div className={"yh" + (supported ? "" : " yh-off")}>
      <div
        className="yh-track"
        role="group"
        aria-label="Período"
        ref={track}
        style={{ height: STAGE_HEIGHT }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endDrag(e, false)}
        onPointerCancel={(e) => endDrag(e, true)}
        // A captura implícita de um botão também dispara este evento, subindo até aqui.
        onLostPointerCapture={(e) => e.target === e.currentTarget && endDrag(e, true)}
        onPointerLeave={(e) => {
          if (drag.current?.id === e.pointerId && !drag.current.moved) drag.current = null;
        }}
        onClickCapture={onClickCapture}
        onKeyDown={onKeyDown}
      >
        <svg className="yh-orbit" aria-hidden="true">
          <defs>
            <linearGradient
              id={id + "line"}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1={BACK_Y}
              x2="0"
              y2={FRONT_Y}
            >
              <stop offset="0" stopColor="var(--accent-text)" stopOpacity=".1" />
              <stop offset="1" stopColor="var(--accent-text)" stopOpacity=".65" />
            </linearGradient>
            {/* Na máscara, preto esconde: o vão em volta do buraco da frente. */}
            <radialGradient id={id + "gap"}>
              <stop offset=".6" stopColor="black" />
              <stop offset="1" stopColor="black" stopOpacity="0" />
            </radialGradient>
            <mask id={id + "mask"} maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={STAGE_HEIGHT}>
              <rect width={width} height={STAGE_HEIGHT} fill="white" />
              <circle cx={width / 2} cy={FRONT_Y} r={ACTIVE_RADIUS * 1.6} fill={`url(#${id}gap)`} />
            </mask>
          </defs>
          <ellipse
            cx={width / 2}
            cy={BACK_Y + RY}
            rx={rx}
            ry={RY}
            stroke={`url(#${id}line)`}
            mask={`url(#${id}mask)`}
          />
        </svg>
        {years.map(({ year, count }) => (
          <button
            type="button"
            key={year}
            data-year={year}
            aria-pressed={year === active}
            aria-label={`${year === RECENT ? "Últimos 4 meses" : year}, ${formatCount(count)} ${count === 1 ? "conquista" : "conquistas"}`}
            onClick={() => year !== active && onSelect(year)}
            onPointerEnter={hover(year)}
            onPointerMove={hover(year)}
            onPointerLeave={leave(year)}
            onBlur={(e) => place(e.relatedTarget)}
          >
            <span>
              <b>{year === RECENT ? "4 meses" : year}</b>
              <small>{formatCount(count)}</small>
            </span>
          </button>
        ))}
        {n > 2 && (
          <>
            <button
              type="button"
              className="yh-arrow yh-prev"
              aria-label="Período anterior"
              onClick={() => select(step(-1))}
            >
              <CaretDown size={16} weight="bold" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="yh-arrow yh-next"
              aria-label="Próximo período"
              onClick={() => select(step(1))}
            >
              <CaretDown size={16} weight="bold" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
