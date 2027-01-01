/**
 * O céu do "Seu sistema": órbitas com cometas, uma estrela por conquista do jogo escolhido
 * e a linha que vai do buraco negro até ele. Só o canvas, sem React.
 */
import type { GameCard } from "../../lib/services/api";
import type { PlacedPlanet, SystemLayout } from "./homeOrbit";
import { noise, planetHome, type Point } from "./starRoute";

/** Tempo para a linha chegar ao jogo, em ms. */
const DRAW = 1100;
const MAX_STARS = 150;
const STAR_SIZES = [1.7, 5.5, 9];
/** As órbitas são arcos à direita do buraco, de -ARC a ARC radianos. */
const ARC = 1.5;

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const easeOut = (v: number) => 1 - (1 - v) ** 4;

export interface PlanetSpot {
  x: number;
  y: number;
  /** Diâmetro. */
  s: number;
}

/** Onde o planeta está agora. Na entrada, sai do buraco em espiral; depois, só balança. */
export function planetPosition(
  sys: SystemLayout,
  planet: PlacedPlanet,
  index: number,
  { t, born, still }: { t: number; born: number | null; still: boolean },
) {
  const v = still ? 1 : born === null ? 0 : clamp((t - born - 120 - index * 70) / 1500);
  const e = easeOut(v);
  const sway = still ? 0 : Math.sin(t / 5200 + planet.phase) * (9 / planet.r);
  const angle = planet.a - (1 - e) * 2.1 + sway;
  return {
    x: sys.cx + planet.r * e * Math.cos(angle),
    y: sys.cy + planet.r * e * Math.sin(angle),
    s: planet.s,
    scale: 0.1 + 0.9 * e,
    alpha: clamp(v * 5),
  };
}

interface Particle {
  r: number;
  on: boolean;
  x: number;
  y: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  t0: number;
  d: number;
  out: boolean;
  al: number;
  ph: number;
}

export interface SystemSky {
  stars: Particle[];
  /** Estrelas entre o centro e o jogo escolhido; `null` sem caminho, e então não há linha. */
  path: Point[] | null;
  /** Falso sem conquistas: a linha segue, sem estrelas nela. */
  flares: boolean;
  /** Quando a linha começa a sair do centro. */
  from: number;
  /** Quando o buraco dispara o anel e o clarão. */
  ringAt: number;
  ring: number;
  flashAt: number;
  /** A linha do jogo anterior, voltando para o buraco. */
  old: { points: Point[]; t0: number; v: number; flares: boolean } | null;
  /** Quando a linha chegou. */
  hit: number;
  /** Jogo escolhido; 0 antes do primeiro. */
  selected: number;
}

export const createSystemSky = (): SystemSky => ({
  stars: [],
  path: [],
  flares: false,
  from: 0,
  ringAt: 0,
  ring: 0,
  flashAt: 0,
  old: null,
  hit: 0,
  selected: 0,
});

/** A linha inteira: da borda do buraco, pelas estrelas, até a borda do planeta. */
function beam(sys: SystemLayout, path: Point[], planet: PlanetSpot): Point[] {
  const { cx, cy, R } = sys;
  const first = path[0] ?? [planet.x, planet.y];
  const last = path[path.length - 1] ?? [cx, cy];
  const out = Math.atan2(first[1] - cy, first[0] - cx);
  const into = Math.atan2(last[1] - planet.y, last[0] - planet.x);
  const edge = planet.s / 2 + 10;
  return [
    [cx + Math.cos(out) * R * 1.05, cy + Math.sin(out) * R * 1.05],
    ...path,
    [planet.x + Math.cos(into) * edge, planet.y + Math.sin(into) * edge],
  ];
}

/** Lugares das estrelas: primeiro os do caminho, depois espalhados pelo céu livre. */
function starSpots(sys: SystemLayout, width: number, path: Point[], count: number, seed: number) {
  const { cx, cy, R, x0, height, planets } = sys;
  const spots = path.slice(0, count);
  const line: Point[] = [[cx, cy], ...path];
  const taken = (x: number, y: number) =>
    Math.hypot(x - cx, (y - cy) * 1.25) < R * 2 ||
    (y < 118 && x < x0 + 775) ||
    (y > cy + R * 1.3 && Math.abs(x - cx) < 190) ||
    planets.some((p) => {
      const [px, py] = planetHome(sys, p);
      return Math.hypot(px - x, py - y) < p.s / 2 + 18;
    }) ||
    spots.some((q) => Math.hypot(q[0] - x, q[1] - y) < 26) ||
    line.some(
      (q, k) =>
        k > 0 && Math.hypot((q[0] + line[k - 1][0]) / 2 - x, (q[1] + line[k - 1][1]) / 2 - y) < 40,
    );
  for (let i = 0; spots.length < count && i < count * 14; i++) {
    const x = 20 + noise(i + seed * 3.7) * (width - 40);
    const y = 24 + noise(i * 1.7 + seed) * (height - 70);
    if (!taken(x, y)) spots.push([x, y]);
  }
  return spots;
}

export interface Selection {
  sys: SystemLayout;
  width: number;
  game: Pick<GameCard, "id" | "total" | "unlocked">;
  path: Point[] | null;
  now: number;
  born: number;
  still: boolean;
  /** Posição atual de um jogo, para recolher a linha dele. */
  spot(id: number): PlanetSpot | undefined;
}

/**
 * Mostra as conquistas de um jogo: as estrelas antigas caem no buraco e as novas saem dele.
 * Sem movimento, vai direto ao fim. Se o jogo é o mesmo (mudou a largura ou os dados), só o
 * caminho e os lugares das estrelas mudam: a animação em andamento segue do ponto em que está.
 */
export function showGame(
  sky: SystemSky,
  { sys, width, game, path, now, born, still, spot }: Selection,
) {
  const { cx, cy } = sys;
  const was = sky.selected;
  const same = was === game.id;
  const count = Math.min(MAX_STARS, game.total);
  const lit = game.total ? Math.round((game.unlocked / game.total) * count) : 0;
  const onPath = path?.length ?? 0;
  const spots = starSpots(sys, width, path ?? [], count, game.id);
  const look = (i: number) => {
    const on = i < lit;
    const big = i < onPath || noise(i * 3.3 + game.id) > 0.72;
    return { on, r: on ? (big ? 9 : 5.5) : 1.7 };
  };
  /** Estrela parada no lugar; quem a faz sair do centro troca a partida e a hora. */
  const star = (i: number): Particle => {
    const [x, y] = spots[i];
    return {
      ...look(i),
      x,
      y,
      sx: cx,
      sy: cy,
      tx: x,
      ty: y,
      t0: 0,
      d: 950,
      out: false,
      al: 0,
      ph: (i * 7.3) % 6.28,
    };
  };
  const previous = !same && !still && was ? spot(was) : undefined;
  const hadFlares = sky.flares;
  sky.selected = game.id;
  sky.flares = game.total > 0;

  if (same) {
    const leaving = sky.stars.filter((p) => p.out);
    const staying = sky.stars.filter((p) => !p.out);
    sky.path = path;
    sky.stars = [
      ...leaving,
      ...spots.map(([tx, ty], i) =>
        staying[i] ? { ...staying[i], ...look(i), sx: cx, sy: cy, tx, ty } : star(i),
      ),
    ];
    return;
  }

  sky.old =
    previous && sky.path
      ? {
          points: beam(sys, sky.path, previous),
          t0: now,
          v: clamp((now - sky.from) / DRAW),
          flares: hadFlares,
        }
      : null;
  sky.path = path;
  sky.hit = 0;

  const gone = still
    ? []
    : sky.stars
        .filter((p) => p.al > 0.02 && !p.out)
        .map((p): Particle => {
          const delay = (Math.hypot(p.x - cx, p.y - cy) / width) * 240;
          return { ...p, sx: p.x, sy: p.y, tx: cx, ty: cy, t0: now + delay, d: 420, out: true };
        });
  const wait = was ? 380 : 500;
  const fresh = spots.map((_, i) => {
    if (still) return star(i);
    const delay = i < onPath ? i * 30 : (i / Math.max(1, count)) * 380;
    return { ...star(i), x: cx, y: cy, t0: now + wait + delay };
  });
  sky.stars = [...gone, ...fresh];

  sky.from = still ? -1e6 : was ? now + wait + 330 : Math.max(now, born) + 1750;
  sky.ringAt = was && !still ? now + 330 : 0;
  sky.flashAt = !was && !still ? now + wait - 80 : 0;
}

export interface SystemBrush {
  g: CanvasRenderingContext2D;
  dpr: number;
  color: string;
  sprites: Map<number, { image: HTMLCanvasElement; size: number }>;
}

/** Prepara o canvas e desenha cada tamanho de estrela uma vez só, já com o brilho. */
export function createSystemBrush(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  rgb: [number, number, number],
): SystemBrush | null {
  const g = canvas.getContext("2d");
  if (!g) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const color = rgb.map((c) => Math.round(c * 255)).join();
  const sprites: SystemBrush["sprites"] = new Map();
  for (const r of STAR_SIZES) {
    const z = Math.ceil((r * 2 + 16) * dpr);
    const image = document.createElement("canvas");
    image.width = image.height = z;
    const x = image.getContext("2d")!;
    x.translate(z / 2, z / 2);
    x.scale(dpr, dpr);
    x.fillStyle = `rgb(${color})`;
    if (r > 3) {
      x.shadowColor = `rgb(${color})`;
      x.shadowBlur = 7 * dpr;
    }
    x.beginPath();
    if (r < 3) x.arc(0, 0, r, 0, 7);
    else {
      const o = r * 0.12;
      x.moveTo(0, -r);
      x.quadraticCurveTo(o, -o, r, 0);
      x.quadraticCurveTo(o, o, 0, r);
      x.quadraticCurveTo(-o, o, -r, 0);
      x.quadraticCurveTo(-o, -o, 0, -r);
    }
    x.fill();
    sprites.set(r, { image, size: z / dpr });
  }
  return { g, dpr, color, sprites };
}

export interface Frame {
  sys: SystemLayout;
  width: number;
  t: number;
  /** `null` antes de a seção aparecer. */
  born: number | null;
  still: boolean;
  /** Planeta escolhido, onde a linha termina. */
  target?: PlanetSpot;
  onFlash(): void;
}

function drawOrbits({ g, color }: SystemBrush, { sys, t, born, still }: Frame) {
  const { cx, cy, radii } = sys;
  const open = still ? 1 : born === null ? 0 : easeOut(clamp((t - born) / 1500));
  radii.forEach((r, k) => {
    g.lineWidth = 1;
    g.strokeStyle = `rgba(${color},${(0.24 - k * 0.035) * open})`;
    g.beginPath();
    g.arc(cx, cy, r * open, -ARC, ARC);
    g.stroke();
    if (still || open < 1) return;
    // Um cometa por órbita, cada um no seu passo.
    const a = ((t / (5200 + k * 1500) + k * 0.31) % 1) * 3.4 - 1.7;
    for (let i = 0; i < 14; i++) {
      g.strokeStyle = `rgba(${color},${0.5 * (1 - i / 14) ** 2})`;
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(cx, cy, r, a - (i + 1) * 0.011, a - i * 0.011 + 0.002);
      g.stroke();
    }
  });
}

function drawStars({ g, sprites }: SystemBrush, sky: SystemSky, { t, still }: Frame) {
  sky.stars = sky.stars.filter((p) => !(p.out && t > p.t0 + p.d));
  for (const p of sky.stars) {
    const v = clamp((t - p.t0) / p.d);
    let zoom = 1;
    if (p.out) {
      const e = v ** 2.6;
      p.x = p.sx + (p.tx - p.sx) * e;
      p.y = p.sy + (p.ty - p.sy) * e ** 0.8;
      zoom = 1 - e * 0.85;
      p.al = 1 - e ** 5;
    } else {
      const e = easeOut(v);
      p.x = p.sx + (p.tx - p.sx) * e;
      p.y = p.sy + (p.ty - p.sy) * easeOut(clamp(v * 1.25));
      zoom = 0.2 + 0.8 * e;
      p.al = clamp(v * 5);
    }
    if (p.al < 0.01) continue;
    const twinkle = still ? 0.8 : Math.sin(t / (640 + p.ph * 70) + p.ph);
    if (p.r > 3) zoom *= 0.95 + 0.07 * twinkle;
    const sprite = sprites.get(p.r)!;
    const d = sprite.size * zoom;
    g.globalAlpha = p.al * (p.on ? 0.72 + 0.2 * twinkle : 0.34);
    g.drawImage(sprite.image, p.x - d / 2, p.y - d / 2, d, d);
  }
  g.globalAlpha = 1;
}

/**
 * Traça a linha até `v` (0 a 1), com um respiro em volta de cada estrela e o brilho das que
 * já alcançou. Devolve a ponta.
 */
function trace(
  { g, color, sprites }: SystemBrush,
  points: Point[],
  v: number,
  alpha: number,
  flares: boolean,
): Point | null {
  if (points.length < 2) return null;
  const lengths = points
    .slice(1)
    .map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  let left = lengths.reduce((a, c) => a + c, 0) * v;
  let tip = points[0];
  for (let i = 0; i < lengths.length && left > 0; i++) {
    const a = points[i];
    const b = points[i + 1];
    const length = lengths[i];
    const ux = (b[0] - a[0]) / length;
    const uy = (b[1] - a[1]) / length;
    const reach = Math.min(left, length);
    const gapStart = i ? 10 : 0;
    const gapEnd = i < lengths.length - 1 ? 10 : 0;
    const end = Math.min(reach, length - gapEnd);
    tip = [a[0] + ux * reach, a[1] + uy * reach];
    if (end > gapStart)
      for (const [lineWidth, strength] of [
        [5, 0.1],
        [1.4, 0.62],
      ]) {
        g.lineWidth = lineWidth;
        g.strokeStyle = `rgba(${color},${strength * alpha})`;
        g.beginPath();
        g.moveTo(a[0] + ux * gapStart, a[1] + uy * gapStart);
        g.lineTo(a[0] + ux * end, a[1] + uy * end);
        g.stroke();
      }
    if (flares && gapEnd && left >= length) {
      const fresh = Math.exp(-((left - length) / 70));
      const sprite = sprites.get(9)!;
      const d = sprite.size * (0.62 + fresh * 1.15);
      g.globalAlpha = alpha * (0.45 + 0.55 * fresh);
      g.drawImage(sprite.image, b[0] - d / 2, b[1] - d / 2, d, d);
      g.globalAlpha = 1;
    }
    left -= length;
  }
  return tip;
}

/** Ponto de luz em três camadas. */
function spark({ g, color }: SystemBrush, at: Point | null, r: number, alpha: number) {
  if (!at) return;
  for (const [size, strength] of [
    [3.2, 0.14],
    [1.9, 0.3],
    [1, 1],
  ]) {
    g.fillStyle = `rgba(${color},${alpha * strength})`;
    g.beginPath();
    g.arc(at[0], at[1], r * size, 0, 7);
    g.fill();
  }
}

function ring({ g, color }: SystemBrush, x: number, y: number, r: number, alpha: number) {
  g.strokeStyle = `rgba(${color},${alpha})`;
  g.lineWidth = 1.6;
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.stroke();
}

function drawBeam(brush: SystemBrush, sky: SystemSky, { sys, t, still, target }: Frame) {
  if (sky.old) {
    const v = clamp((t - sky.old.t0) / 320);
    if (v >= 1) sky.old = null;
    else {
      const tip = trace(brush, sky.old.points, sky.old.v * (1 - v * v), 1, sky.old.flares);
      spark(brush, tip, 3.4, 1);
    }
  }
  if (!sky.selected || !target || t <= sky.from) return;
  const v = clamp((t - sky.from) / DRAW);
  const eased = v < 0.5 ? 2 * v * v : 1 - (2 - 2 * v) ** 2 / 2;
  // Sem caminho livre não se traça nada por cima dos outros: resta o anel de chegada.
  const points = sky.path && beam(sys, sky.path, target);
  if (points) {
    const tip = trace(brush, points, eased, 1, sky.flares);
    if (v < 1) return spark(brush, tip, 3.2, 1);
  } else if (v < 1) return;

  if (!sky.hit) sky.hit = t;
  if (still) return;
  // Um pulso de luz percorre a linha de tempos em tempos.
  const u = ((t - sky.hit) / 3400) % 1;
  if (points && u < 0.55) {
    brush.g.save();
    brush.g.globalAlpha = 0;
    const at = trace(brush, points, u / 0.55, 0, false);
    brush.g.restore();
    spark(brush, at, 2, 0.85 * Math.sin((u / 0.55) * Math.PI));
  }
  const h = clamp((t - sky.hit) / 800);
  if (h < 1) ring(brush, target.x, target.y, target.s / 2 + 8 + easeOut(h) * 26, (1 - h) * 0.7);
}

export function drawSystemSky(brush: SystemBrush, sky: SystemSky, frame: Frame) {
  const { g, dpr } = brush;
  const { sys, width, t } = frame;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, width, sys.height);
  drawOrbits(brush, frame);
  drawStars(brush, sky, frame);
  g.lineCap = "round";
  if (sky.flashAt && t >= sky.flashAt) {
    sky.flashAt = 0;
    frame.onFlash();
  }
  if (sky.ringAt && t >= sky.ringAt) {
    sky.ringAt = 0;
    sky.ring = t;
    frame.onFlash();
  }
  drawBeam(brush, sky, frame);
  if (sky.ring) {
    const v = clamp((t - sky.ring) / 900);
    if (v >= 1) sky.ring = 0;
    else ring(brush, sys.cx, sys.cy, sys.R * (1.02 + easeOut(v) * 0.75), (1 - v) * 0.55);
  }
}
