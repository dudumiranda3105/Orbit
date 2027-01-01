import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { DownloadSimple } from "@phosphor-icons/react";
import { MagnifyingGlass, OrbitNavIcon } from "../../ui";
import { home, listGames, type GameCard } from "../../lib/services/api";
import { getStoredSession } from "../../lib/services/supabase";
import { formatCount } from "../../lib/utils/format";
import { background, media } from "../../lib/utils/media";
import { WindowControls } from "./WindowControls";
import { useCoverSrc } from "../games/useCoverSrc";
import logo from "../../assets/logo.png";
import "./TopBar.css";

const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const PLANETS = [
  { to: "/", name: "Home", icon: "home" },
  { to: "/biblioteca", name: "Biblioteca", icon: "library" },
  { to: "/conquistas", name: "Conquistas", icon: "achievements" },
  { to: "/atualizacoes", name: "Atualizações", icon: "updates" },
] as const;

/* ---------- planetas, órbita e viagem do cometa ---------- */
const MID = 20; // altura do topo do arco
const STEPS = 48;
const SPARKS = 9;
const TAIL = 170;
const soft = (v: number) => v * v * v * (v * (v * 6 - 15) + 10); // sai e chega sem tranco

/** A órbita é um arco de círculo. `u` é a posição em planetas. */
function orbitOf(gap: number) {
  const half = (PLANETS.length - 1) / 2;
  const width = gap * half * 2 + 160,
    cx = width / 2;
  const sag = gap < 108 ? 10 : 13;
  const r = ((gap * half) ** 2 + sag * sag) / (2 * sag);
  const x = (u: number) => cx + (u - half) * gap;
  const y = (px: number) => MID + r - Math.sqrt(r * r - (px - cx) ** 2);
  return { width, cx, r, x, y };
}

function useGap(ref: RefObject<HTMLElement | null>) {
  const [gap, setGap] = useState(108);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setGap(el.clientWidth <= 1080 ? 86 : 108);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return gap;
}

/** Cauda com a curva da própria órbita, afinando para trás. */
function Tail({ r }: { r: number }) {
  const id = "tail" + useId().replace(/[^\w-]/g, "");
  const shape = (h: number, len: number) => {
    const up: string[] = [],
      down: string[] = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24,
        x = -len * t,
        y = (x * x) / (2 * r),
        k = h * (1 - t) ** 1.25;
      up.push(`${x.toFixed(1)} ${(y - k).toFixed(2)}`);
      down.unshift(`${x.toFixed(1)} ${(y + k).toFixed(2)}`);
    }
    return `M${[...up, ...down].join("L")}Z`;
  };
  const fill = `url(#${id})`;
  return (
    <svg viewBox={`${-TAIL} -30 ${TAIL} 60`} width={TAIL} height={60}>
      <defs>
        <linearGradient
          id={id}
          gradientUnits="userSpaceOnUse"
          x1="0"
          x2={-TAIL}
          y1="0"
          y2="0"
        >
          <stop offset="0" stopColor="var(--accent-text)" />
          <stop offset=".45" stopColor="var(--accent-text)" stopOpacity=".5" />
          <stop offset="1" stopColor="var(--accent-text)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="halo" fill={fill} d={shape(9, TAIL)} />
      <path className="mid" fill={fill} d={shape(5, TAIL * 0.9)} />
      <path fill={fill} d={shape(2.2, TAIL)} />
    </svg>
  );
}

/** O desenho do que viaja. Sem `animate` devolve uma lista vazia. */
function fly(
  layer: Element,
  orbit: ReturnType<typeof orbitOf>,
  from: number,
  to: number,
  duration: number,
): Animation[] {
  const [comet, ...sparks] = Array.from(layer.children) as HTMLElement[];
  if (typeof comet.animate !== "function") return [];
  const tail = comet.firstElementChild as SVGElement;
  const { cx, r, x, y } = orbit;
  const side = to > from ? 1 : -1,
    far = Math.min(1, Math.abs(to - from) / 1.6);
  const steps = Array.from({ length: STEPS + 1 }, (_, k) => k / STEPS);
  const at = (v: number) => x(from + (to - from) * soft(v));
  const rush = (v: number) => 16 * v * v * (1 - v) * (1 - v); // 0 parado, 1 no meio do caminho
  return [
    // Gira em volta do centro da órbita: cabeça e cauda ficam sempre em cima da curva.
    comet.animate(
      steps.map((v) => {
        const angle = (Math.asin((at(v) - cx) / r) * 180) / Math.PI;
        return {
          transform: `translate(${cx}px,${MID + r}px) rotate(${angle.toFixed(3)}deg) translateY(${-r}px) scaleX(${side})`,
          opacity: Math.min(1, v / 0.12, (1 - v) / 0.08),
        };
      }),
      { duration, fill: "both" },
    ),
    // Altura ao quadrado: encolhendo assim, a cauda continua com a mesma curva da órbita.
    tail.animate(
      steps.map((v) => {
        const k = 0.2 + rush(v) * (0.45 + 0.35 * far);
        return { transform: `scale(${k.toFixed(3)},${(k * k).toFixed(3)})` };
      }),
      { duration, fill: "both" },
    ),
    ...sparks.map((spark, i) => {
      const v = 0.24 + (i / (SPARKS - 1)) * 0.52,
        px = at(v),
        dy = (((i * 7) % 5) - 2) * 3.2;
      const put = (dx: number, q: number, k: number) =>
        `translate(${(px + dx * side).toFixed(1)}px,${(y(px) + q).toFixed(1)}px) scale(${k})`;
      return spark.animate(
        [
          { transform: put(-4, dy * 0.2, 1), opacity: 0 },
          { transform: put(-1, dy * 0.4, 1), opacity: 0.9, offset: 0.12 },
          { transform: put(9, dy + 2, 0.2), opacity: 0 },
        ],
        {
          duration: 760,
          delay: v * duration,
          easing: "cubic-bezier(.2,.6,.4,1)",
          fill: "both",
        },
      );
    }),
  ];
}

/** Leva o cometa até o planeta `at` e diz qual anel está aceso (-1: nenhum). */
function useTravel(
  layer: RefObject<HTMLElement | null>,
  at: number,
  gap: number,
) {
  const [lit, setLit] = useState(at);
  const pos = useRef(at);
  const last = useRef(at);
  const drawnGap = useRef(gap);

  useLayoutEffect(() => {
    // Só o espaço entre planetas mudou: reposiciona sem viajar.
    const resized = drawnGap.current !== gap;
    drawnGap.current = gap;
    if (at < 0) {
      pos.current = last.current;
      setLit(-1);
      return;
    }
    last.current = at;
    const from = pos.current;
    const duration = 480 + Math.abs(at - from) * 260;
    const still =
      resized ||
      from < 0 ||
      Math.abs(from - at) < 0.001 ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const running = still
      ? []
      : fly(layer.current!, orbitOf(gap), from, at, duration);
    if (!running.length) {
      pos.current = at;
      setLit(at);
      return;
    }
    setLit(-1);
    const start = performance.now();
    const ring = setTimeout(() => setLit(at), duration * 0.84);
    return () => {
      clearTimeout(ring);
      const v = Math.min(1, Math.max(0, (performance.now() - start) / duration));
      pos.current = from + (at - from) * soft(v);
      running.forEach((a) => a.cancel());
    };
  }, [layer, at, gap]);

  return lit;
}

function Planets({ at, gap }: { at: number; gap: number }) {
  const { pathname } = useLocation();
  const { width, r, x, y } = orbitOf(gap);
  const comet = useRef<HTMLSpanElement>(null);
  const lit = useTravel(comet, at, gap);

  return (
    <nav
      className="top-sys"
      aria-label="Páginas"
      data-tauri-drag-region
      style={{ width }}
    >
      <svg
        className="top-line"
        viewBox={`0 0 ${width} 60`}
        width={width}
        height={60}
        aria-hidden="true"
      >
        <path d={`M0 ${y(0)}A${r} ${r} 0 0 1 ${width} ${y(width)}`} />
      </svg>
      <span className="top-comet" ref={comet} aria-hidden="true">
        <span className="top-cm">
          <Tail r={r} />
          <b />
        </span>
        {Array.from({ length: SPARKS }, (_, i) => (
          <em key={i} />
        ))}
      </span>
      {/* `Link`: o `NavLink` não marca `aria-current` em /jogo/…, que acende Biblioteca. */}
      {PLANETS.map((p, i) => (
        <Link
          key={p.to}
          to={p.to}
          aria-current={
            at !== i ? undefined : pathname === p.to ? "page" : "true"
          }
          className={
            "top-pl" + (at === i ? " on" : "") + (lit === i ? " lit" : "")
          }
          style={{ left: x(i), top: y(x(i)) }}
        >
          <span className="top-ball">
            {p.icon === "updates"
              ? <DownloadSimple className="top-update-icon" size={20} aria-hidden="true" />
              : <OrbitNavIcon name={p.icon} />}
            <svg className="top-ring" viewBox="0 0 44 44" aria-hidden="true">
              <circle cx="22" cy="22" r="20.5" pathLength={100} />
            </svg>
          </span>
          <b>{p.name}</b>
        </Link>
      ))}
    </nav>
  );
}

/* ---------- busca ---------- */
function ResultCover({ game }: { game: GameCard }) {
  const { src, onError } = useCoverSrc(game);
  return src ? (
    <img src={media(src)} alt="" onError={onError} />
  ) : (
    <span className="top-nocover" />
  );
}

function Search() {
  const [open, setOpen] = useState(false),
    [term, setTerm] = useState(""),
    [idx, setIdx] = useState(0);
  const box = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null),
    lens = useRef<HTMLButtonElement>(null),
    navigate = useNavigate();
  const {
    data: games = [],
    error,
    isPending,
  } = useQuery({
    queryKey: ["search"],
    queryFn: () =>
      listGames({ sort: "name", installedOnly: false, includeHidden: false }),
    enabled: !!term.trim(),
  });
  const results = games
    .filter((g) => norm(g.name).includes(norm(term.trim())))
    .slice(0, 7);
  const focus = () => {
    input.current?.focus();
    input.current?.select();
  };
  // Fechado, o campo está inerte: o foco só entra depois que ele abre.
  useEffect(() => {
    if (open) focus();
  }, [open]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.ctrlKey &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        setOpen(true);
        focus();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  // Nas áreas de arrasto o Tauri cancela o pointerdown e o campo não perde o foco.
  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) {
      if (!box.current?.contains(e.target as Node)) shut();
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  // Clicar na moldura da busca não pode tirar o foco do campo.
  function keepFocus(e: MouseEvent) {
    if (e.target !== input.current) e.preventDefault();
  }
  function shut() {
    setTerm("");
    setOpen(false);
  }
  function go(id: number) {
    navigate("/jogo/" + id);
    shut();
    input.current?.blur();
  }
  return (
    <div
      ref={box}
      className={"top-search" + (open ? " open" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          shut();
          lens.current?.focus();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) shut();
      }}
    >
      <button
        type="button"
        ref={lens}
        className="top-ib"
        aria-label="Buscar jogo"
        aria-expanded={open}
        tabIndex={open ? -1 : 0}
        onClick={() => {
          setOpen(true);
          focus();
        }}
      >
        <MagnifyingGlass size={23} />
      </button>
      <div className="top-field" inert={!open} onMouseDown={keepFocus}>
        <MagnifyingGlass size={19} />
        <input
          ref={input}
          aria-label="Buscar jogo"
          placeholder="Buscar jogo"
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setIdx(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && results[idx]) go(results[idx].id);
            if (
              (e.key === "ArrowDown" || e.key === "ArrowUp") &&
              results.length
            ) {
              e.preventDefault();
              setIdx(
                (idx + (e.key === "ArrowDown" ? 1 : -1) + results.length) %
                  results.length,
              );
            }
          }}
        />
        <kbd>Ctrl K</kbd>
      </div>
      {open && term.trim() && (results.length || error || !isPending) && (
        <div className="top-res" onMouseDown={keepFocus}>
          {results.map((g, i) => (
            <button
              type="button"
              key={g.id}
              className={i === idx ? "selected" : ""}
              onClick={() => go(g.id)}
            >
              <ResultCover game={g} />
              {g.name}
            </button>
          ))}
          {!results.length && (
            <p>{error ? "Falha na busca" : "Nenhum jogo encontrado"}</p>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- topo ---------- */
export function TopBar() {
  const [cloudName, setCloudName] = useState(
    () => getStoredSession()?.user.username || "",
  );
  const header = useRef<HTMLElement>(null);
  const gap = useGap(header);
  const { pathname } = useLocation();
  const { data } = useQuery({ queryKey: ["home"], queryFn: home });
  useEffect(() => {
    const sync = () => setCloudName(getStoredSession()?.user.username || "");
    window.addEventListener("orbit-auth", sync);
    return () => window.removeEventListener("orbit-auth", sync);
  }, []);
  const displayName =
    data?.card.name && data.card.name !== "Jogador"
      ? data.card.name
      : cloudName || data?.card.name || "Jogador";
  const avatar = data?.card.avatar;
  const at = pathname.startsWith("/jogo/")
    ? 1
    : PLANETS.findIndex((p) => p.to === pathname);
  return (
    <header className="top" ref={header} data-tauri-drag-region>
      <Link to="/" className="top-brand" aria-label="Orbit, ir para a Home">
        <img src={logo} alt="" />
      </Link>
      <Planets at={at} gap={gap} />
      <div className="top-right" data-tauri-drag-region>
        <Search />
        <NavLink
          to="/configuracoes"
          aria-label="Configurações"
          className={({ isActive }) =>
            "top-ib top-gear" + (isActive ? " on" : "")
          }
        >
          <OrbitNavIcon name="settings" />
          <span className="top-tip" aria-hidden="true">
            Configurações
          </span>
        </NavLink>
        <NavLink
          to="/perfil"
          aria-label={`Perfil de ${displayName}`}
          className={({ isActive }) => "top-me" + (isActive ? " on" : "")}
        >
          <span
            className={"top-av" + (data?.card.avatarShape === "square" ? " square" : "")}
            style={background(avatar)}
          >
            {!avatar && <OrbitNavIcon name="profile" />}
          </span>
          <span className="top-who">
            <b>{displayName}</b>
            <small>
              {formatCount(data?.card.achievements ?? 0)} conquistas
            </small>
          </span>
        </NavLink>
        <WindowControls />
      </div>
    </header>
  );
}
