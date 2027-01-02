import { useId, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import type { FamilyOwner } from "../../lib/services/api";
import { media } from "../../lib/utils/media";
import { canAnimate, easeInOut, easeOut, tween } from "../../ui";
import { BigHole, createBigApi } from "../shared/BigHole";
import {
  HOLE_SHADOW,
  horizonPath,
  ORBIT_APEX,
  ORBIT_EDGE,
  ORBIT_HEIGHT,
  orbitY,
  planetX,
} from "./familyOrbit";
import { familyRoute, routeLengths, routePoint } from "./familyRoute";
import { FamilySky } from "./FamilySky";
import { noise } from "../home/starRoute";
import "./FamilySystem.css";

interface Props {
  members: FamilyOwner[];
  value: string | null;
  onChange: (steamId: string | null) => void;
  /** Jogos à vista: as estrelas do céu. */
  count: number;
}

const INTRO_WAIT = 260;
const INTRO_STAGGER = 90;
const INTRO_FLIGHT = 1050;
const SPARK = "M0-6.5 1.3-1.3 6.5 0 1.3 1.3 0 6.5-1.3 1.3-6.5 0-1.3-1.3Z";

// A entrada dos planetas acontece uma vez por execução do app.
let introPlayed = false;

/** A constelação até o membro em `x`, desenhada de 0 a 1 por `set`. */
function createConstellation(group: SVGGElement, x: number, width: number, id: string) {
  const points = familyRoute(x, width, Number(id.slice(-5)) || 0);
  const { total, at } = routeLengths(points);
  const d = "M" + points.map(([px, py]) => `${px.toFixed(1)} ${py.toFixed(1)}`).join("L");
  const add = <K extends keyof SVGElementTagNameMap>(
    parent: Element,
    tag: K,
    attributes: Record<string, string>,
  ) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
    parent.append(el);
    return el;
  };
  const root = add(group, "g", { class: "fs-route" });
  const path = (name: string) => add(root, "path", { class: name, d, pathLength: "1" });
  const halo = path("fs-glow");
  const line = path("fs-line");
  const run = path("fs-run");
  const stars = points.slice(1, -1).map(([px, py], i) => {
    const place = add(root, "g", { transform: `translate(${px} ${py})` });
    const star = add(place, "path", { class: "fs-star", d: SPARK });
    star.style.setProperty("--s", (0.75 + noise(i + 40 + points.length) * 0.6).toFixed(2));
    return star;
  });
  const head = add(root, "circle", { class: "fs-head", r: "3.4" });

  const route = {
    total,
    progress: 0,
    set(progress: number) {
      route.progress = progress;
      for (const el of [halo, line]) el.style.strokeDashoffset = String(1 - progress);
      stars.forEach((star, i) => star.classList.toggle("on", progress >= at[i + 1] - 0.005));
      const [hx, hy] = routePoint(points, progress);
      head.setAttribute("cx", String(hx));
      head.setAttribute("cy", String(hy));
      head.style.opacity = progress > 0.01 && progress < 0.99 ? "1" : "0";
      // o brilho só percorre a linha inteira
      run.style.opacity = progress >= 1 ? "" : "0";
    },
    remove: () => root.remove(),
  };
  route.set(0);
  return route;
}

function Face({ owner }: { owner: FamilyOwner }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="fs-face" aria-hidden="true">
      {owner.avatar && !failed ? (
        <img src={media(owner.avatar)} alt="" onError={() => setFailed(true)} />
      ) : (
        (owner.name.trim()[0] ?? "?").toUpperCase()
      )}
    </span>
  );
}

export function FamilySystem({ members, value, onChange, count }: Props) {
  // quem está aceso: null é "Todo mundo", false é ninguém (constelação a caminho)
  const [lit, setLit] = useState<string | null | false>(value);
  const [width, setWidth] = useState(1280);
  const orb = useRef<HTMLDivElement>(null);
  const lines = useRef<SVGGElement>(null);
  const rim = useRef<SVGLinearGradientElement>(null);
  const planets = useRef(new Map<string, HTMLButtonElement>());
  const api = useRef(createBigApi());
  const id = useId();
  // estado da animação: os quadros mexem direto no DOM, sem renderizar
  const anim = useRef({
    width: 1280,
    x: null as number | null,
    selected: value,
    route: null as ReturnType<typeof createConstellation> | null,
    stop: () => {},
    stopIntro: () => {},
    spinTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    intro: null as boolean | null,
  }).current;
  const ids = members.map((m) => m.steamId);
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const hasMembers = members.length > 0;

  const indexOf = (steamId: string | null) =>
    steamId === null ? -1 : idsRef.current.indexOf(steamId);
  const target = (steamId: string | null) => {
    const index = indexOf(steamId);
    return index < 0 ? anim.width / 2 : planetX(index, idsRef.current.length, anim.width);
  };
  function put(steamId: string, x: number, opacity = 1) {
    const el = planets.current.get(steamId);
    if (!el) return;
    el.style.transform = `translate(${x}px,${orbitY(x, anim.width)}px)`;
    el.style.opacity = opacity >= 1 ? "" : String(opacity);
  }
  /** A luz do horizonte vai para `x`. */
  function light(x: number) {
    anim.x = x;
    orb.current?.style.setProperty("--lx", x + "px");
    rim.current?.setAttribute("gradientTransform", `translate(${x - anim.width / 2} 0)`);
  }
  function build(steamId: string) {
    anim.route = createConstellation(lines.current!, target(steamId), anim.width, steamId);
    return anim.route;
  }
  /** Largura nova ou outra família: tudo no lugar, sem viagem. */
  function relayout() {
    anim.stop();
    anim.stopIntro();
    anim.width = orb.current?.clientWidth || anim.width;
    setWidth(anim.width);
    idsRef.current.forEach((steamId) => put(steamId, target(steamId)));
    light(target(anim.selected));
    anim.route?.remove();
    anim.route = null;
    if (indexOf(anim.selected) >= 0) build(anim.selected!).set(1);
    setLit(anim.selected);
  }
  function travel(next: string | null) {
    anim.stop();
    anim.selected = next;
    setLit(false);
    const middle = anim.width / 2;
    const from = anim.x ?? middle;
    api.current.flash(0.55);
    api.current.spin = 5;
    clearTimeout(anim.spinTimer);
    anim.spinTimer = setTimeout(() => (api.current.spin = 0), 700);

    const grow = () => {
      anim.route?.remove();
      anim.route = null;
      const start = anim.x ?? from;
      const to = target(next);
      const move = (e: number) => light(start + (to - start) * e);
      if (indexOf(next) < 0) {
        anim.stop = tween(520, move, easeOut, () => {
          setLit(next);
          if (next === null) api.current.flash(1.1);
        });
        return;
      }
      const route = build(next!);
      anim.stop = tween(
        620 + route.total * 1.05,
        (e) => {
          route.set(e);
          move(e);
        },
        easeInOut,
        () => {
          route.set(1);
          light(to);
          setLit(next);
        },
      );
    };

    // recolhe a constelação anterior antes de sair de novo
    const old = anim.route;
    if (!old) return grow();
    const progress = old.progress;
    const back = next === null ? middle : from + (middle - from) * 0.55;
    anim.stop = tween(
      360 + progress * 140,
      (e) => {
        old.set(progress * (1 - e));
        light(from + (back - from) * e);
      },
      easeInOut,
      grow,
    );
  }

  const membersKey = ids.join(",");
  useLayoutEffect(relayout, [membersKey]);

  useLayoutEffect(() => {
    const node = orb.current;
    const observer =
      !node || typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (node.clientWidth && node.clientWidth !== anim.width) relayout();
          });
    if (node) observer?.observe(node);
    return () => {
      observer?.disconnect();
      anim.stop();
      clearTimeout(anim.spinTimer);
      api.current.spin = 0;
    };
  }, []);

  // entrada: os planetas saem do buraco negro, de fora para dentro
  useLayoutEffect(() => {
    if (!hasMembers) return;
    anim.intro ??= !introPlayed && anim.selected === null;
    introPlayed = true;
    if (!anim.intro || !canAnimate()) return;
    api.current.flash(1);
    const half = Math.ceil(idsRef.current.length / 2);
    const total = INTRO_WAIT + (half - 1) * INTRO_STAGGER + INTRO_FLIGHT;
    const frame = (t: number) => {
      const elapsed = t * total;
      const middle = anim.width / 2;
      idsRef.current.forEach((steamId, i) => {
        const inner = i < half ? half - 1 - i : i - half;
        const delay = INTRO_WAIT + (half - 1 - inner) * INTRO_STAGGER;
        const v = Math.max(0, Math.min(1, (elapsed - delay) / INTRO_FLIGHT));
        put(steamId, middle + (target(steamId) - middle) * easeOut(v), v * 2.2);
      });
    };
    frame(0);
    const cancel = tween(total, frame, (t) => t, () => (anim.intro = false));
    anim.stopIntro = () => {
      cancel();
      planets.current.forEach((el) => (el.style.opacity = ""));
      anim.stopIntro = () => {};
    };
    return () => anim.stopIntro();
  }, [hasMembers]);

  // a seleção também muda de fora (foto no card, Limpar filtros)
  useLayoutEffect(() => {
    if (anim.selected !== value) travel(value);
  }, [value]);

  const tilt = (event: PointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    api.current.tx = ((event.clientX - rect.left) / rect.width - 0.5) * 1.1;
    api.current.ty = (event.clientY - rect.top) / rect.height - 0.5;
  };
  const level = () => {
    api.current.tx = api.current.ty = 0;
  };

  const planetButtons = members.map((m) => (
    <button
      key={m.steamId}
      ref={(el) => {
        if (!el) return;
        planets.current.set(m.steamId, el);
        return () => {
          planets.current.delete(m.steamId);
        };
      }}
      type="button"
      className={"fs-pl" + (lit === m.steamId ? " lit" : "")}
      aria-pressed={value === m.steamId}
      title={value === m.steamId ? `Remover filtro de ${m.name}` : `Jogos de ${m.name}`}
      onClick={() => onChange(value === m.steamId ? null : m.steamId)}
    >
      <span className="fs-b">
        <svg className="fs-ring" viewBox="0 0 50 50" aria-hidden="true">
          <circle cx="25" cy="25" r="23.5" pathLength="1" />
        </svg>
        <Face key={m.avatar} owner={m} />
      </span>
      <span className="fs-t">{m.name}</span>
    </button>
  ));
  const half = Math.ceil(members.length / 2);
  const middle = width / 2;
  const horizon = horizonPath(width);
  const ball = (
    <span className="fs-ball" aria-hidden="true">
      <BigHole shadow={HOLE_SHADOW} inc={0.13} roll={0} outer={6} api={api} />
    </span>
  );

  return (
    <div
      ref={orb}
      className={"fs-orb" + (value !== null ? " any" : "")}
      style={{ height: ORBIT_HEIGHT }}
      {...(hasMembers
        ? { role: "group", "aria-label": "Filtrar por membro da família" }
        : { "aria-hidden": true })}
      onPointerMove={tilt}
      onPointerLeave={level}
    >
      <i className="fs-air" />
      <FamilySky width={width} count={count} selected={value} focus={target(value)} />
      <svg viewBox={`0 0 ${width} ${ORBIT_HEIGHT}`} fill="none" aria-hidden="true">
        <defs>
          <linearGradient
            id={id + "rim"}
            ref={rim}
            gradientUnits="userSpaceOnUse"
            x1={-width * 0.06}
            x2={width * 1.06}
            y1="0"
            y2="0"
          >
            <stop offset="0" stopColor="var(--accent-text)" stopOpacity="0" />
            <stop offset=".5" stopColor="var(--accent-text)" />
            <stop offset="1" stopColor="var(--accent-text)" stopOpacity="0" />
          </linearGradient>
          {/* a curva some por baixo do disco do buraco */}
          <linearGradient
            id={id + "gap"}
            gradientUnits="userSpaceOnUse"
            x1={middle - 170}
            x2={middle + 170}
            y1="0"
            y2="0"
          >
            <stop offset="0" stopColor="#fff" />
            <stop offset=".25" stopColor="#000" />
            <stop offset=".75" stopColor="#000" />
            <stop offset="1" stopColor="#fff" />
          </linearGradient>
          <mask
            id={id + "cut"}
            maskUnits="userSpaceOnUse"
            x="0"
            y="0"
            width={width}
            height={ORBIT_HEIGHT}
          >
            <rect width={width} height={ORBIT_HEIGHT} fill={`url(#${id}gap)`} />
          </mask>
        </defs>
        <path
          className="fs-ground"
          d={`M0 ${ORBIT_EDGE}Q${middle} ${2 * ORBIT_APEX - ORBIT_EDGE} ${width} ${ORBIT_EDGE}V${ORBIT_HEIGHT}H0Z`}
        />
        <g mask={`url(#${id}cut)`}>
          <path className="fs-base" d={horizon} />
          <path className="fs-limb" d={horizon} stroke={`url(#${id}rim)`} />
        </g>
        <g ref={lines} />
      </svg>
      {/* "Todo mundo" entre as duas metades: o Tab segue o que se vê */}
      {planetButtons.slice(0, half)}
      {/* o elemento que segura a bola não troca: recriá-lo abriria outro contexto WebGL */}
      <div
        key="all"
        className={"fs-hole" + (lit === null || !hasMembers ? " lit" : "")}
        style={{ top: ORBIT_APEX }}
      >
        {ball}
        {hasMembers && (
          <button
            type="button"
            className={lit === null ? "lit" : ""}
            aria-pressed={value === null}
            onClick={() => (value === null ? api.current.flash(1.2) : onChange(null))}
          >
            <span className="fs-t">Todo mundo</span>
          </button>
        )}
      </div>
      {planetButtons.slice(half)}
    </div>
  );
}
