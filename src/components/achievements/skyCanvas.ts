/** Desenho do céu: raios dos dias, estrelas das raras e anel. */
import { SKY_WIDTH, type Star } from "./achievementYear";
import { TURN_MS } from "./yearOrbit";

export const SKY_HEIGHT = 500;
export const HORIZON_TOP = 392;
export const HORIZON_SAG = 44;

/** Altura da curva do horizonte em `x`. */
export const horizonY = (x: number) => {
  const u = (x / SKY_WIDTH - 0.5) * 2;
  return HORIZON_TOP + HORIZON_SAG * u * u;
};

const DAYS = 366;
const STAR_SIZES = [2.6, 6.5, 11];
const easeOut = (v: number) => 1 - (1 - v) ** 4;
const easeIn = (v: number) => v ** 2.6;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

interface Particle {
  id: number | null;
  r: number;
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
export interface Point {
  x: number;
  y: number;
}
export interface Bar {
  /** Posição do dia no período. */
  index: number;
  length: number;
}
export interface SkyAnim {
  from: Float32Array;
  to: Float32Array;
  now: Float32Array;
  t0: number;
  originX: number;
  particles: Particle[];
  /** Chegada do ano escolhido à frente da órbita. */
  arrival: { x: number; y: number; at: number } | null;
  ring: { x: number; y: number; t0: number } | null;
}

export const createSkyAnim = (): SkyAnim => ({
  from: new Float32Array(DAYS),
  to: new Float32Array(DAYS),
  now: new Float32Array(DAYS),
  t0: -1,
  originX: SKY_WIDTH / 2,
  particles: [],
  arrival: null,
  ring: null,
});

const heights = (bars: Bar[]) => {
  const out = new Float32Array(DAYS);
  for (const bar of bars) out[bar.index] = bar.length;
  return out;
};

const particle = (s: Star, from: Point, t0: number, d: number): Particle => ({
  id: s.a.id,
  r: s.r,
  x: from.x,
  y: from.y,
  sx: from.x,
  sy: from.y,
  tx: s.x,
  ty: s.y,
  t0,
  d,
  out: false,
  al: 0,
  ph: s.a.id % 63,
});

/** Põe o céu direto no estado final, sem animação. */
export function settle(anim: SkyAnim, bars: Bar[], stars: Star[]) {
  anim.to = heights(bars);
  anim.from = anim.to.slice();
  anim.now = anim.to.slice();
  anim.t0 = -1;
  anim.arrival = null;
  anim.particles = stars.map((s) => ({ ...particle(s, s, 0, 1), al: 1 }));
}

/**
 * Entrada ou troca de período: os raios crescem a partir do buraco da frente, as estrelas antigas
 * caem nele e, com o ano novo já na frente, as novas saem dele.
 */
export function transition(
  anim: SkyAnim,
  bars: Bar[],
  stars: Star[],
  { first, origin, now }: { first: boolean; origin: Point; now: number },
) {
  anim.from = anim.now.slice();
  anim.to = heights(bars);
  anim.t0 = now + (first ? 150 : 480);
  anim.originX = first ? SKY_WIDTH / 2 : origin.x;
  const gone = anim.particles
    .filter((p) => p.al > 0.02)
    .slice(0, 260)
    .map((p): Particle => {
      const delay = (Math.hypot(p.x - origin.x, p.y - origin.y) / SKY_WIDTH) * 260;
      return {
        ...p,
        id: null,
        sx: p.x,
        sy: p.y,
        tx: origin.x,
        ty: origin.y,
        t0: now + delay,
        d: 430,
        out: true,
      };
    });
  const born = first ? 500 : TURN_MS - 10;
  anim.particles = [
    ...gone,
    ...stars.map((s, n) =>
      particle(s, origin, now + born + (n / Math.max(1, stars.length)) * 420, 950),
    ),
  ];
  // Só a última troca tem chegada.
  anim.arrival = first ? null : { ...origin, at: now + TURN_MS };
  return born;
}

export interface Brush {
  g: CanvasRenderingContext2D;
  /** px de CSS por unidade do céu. */
  k: number;
  dpr: number;
  height: number;
  color: string;
  sprites: Map<number, { image: HTMLCanvasElement; size: number }>;
}

/** Prepara o canvas e desenha cada tamanho de estrela uma vez só, já com o brilho. */
export function createBrush(
  canvas: HTMLCanvasElement,
  width: number,
  rgb: [number, number, number],
): Brush | null {
  const g = canvas.getContext("2d");
  if (!g) return null;
  const k = width / SKY_WIDTH;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const height = SKY_HEIGHT * k + 170;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.style.height = height + "px";
  const color = rgb.map((c) => Math.round(c * 255)).join();
  const sprites: Brush["sprites"] = new Map();
  for (const r of STAR_SIZES) {
    const z = Math.ceil((r * 2 + 16) * k * dpr);
    const image = document.createElement("canvas");
    image.width = image.height = z;
    const x = image.getContext("2d")!;
    x.translate(z / 2, z / 2);
    x.scale(k * dpr, k * dpr);
    x.fillStyle = `rgb(${color})`;
    if (r > 3) {
      x.shadowColor = `rgb(${color})`;
      x.shadowBlur = 7 * k * dpr;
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
    sprites.set(r, { image, size: z / (k * dpr) });
  }
  return { g, k, dpr, height, color, sprites };
}

export function drawSky(
  brush: Brush,
  anim: SkyAnim,
  {
    t,
    side,
    days,
    barWidth,
    still,
    hotDay,
    hotStar,
    hovering,
    onArrive,
  }: {
    t: number;
    side: number;
    days: number;
    barWidth: number;
    still: boolean;
    hotDay: number;
    hotStar: number | null;
    hovering: boolean;
    onArrive: () => void;
  },
) {
  const { g, k, dpr, height, color, sprites } = brush;
  g.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
  g.clearRect(0, 0, SKY_WIDTH, height / k);

  const wave = still ? -999 : ((t / 7600) % 1) * (SKY_WIDTH + 700) - 350;
  // Um período mais curto não deixa altura guardada depois do fim.
  anim.now.fill(0, days);
  for (let i = 0; i < days; i++) {
    const x = side + (i / (days - 1)) * (SKY_WIDTH - side * 2);
    let length = anim.to[i];
    if (anim.t0 > 0) {
      const v = clamp((t - anim.t0 - (Math.abs(x - anim.originX) / SKY_WIDTH) * 620) / 760);
      length = anim.from[i] + (anim.to[i] - anim.from[i]) * easeOut(v);
    }
    anim.now[i] = length;
    if (length < 0.6) continue;
    const y = horizonY(x) - 2;
    const near = Math.exp(-((x - wave) ** 2) / 9000);
    const alpha = hotDay === i ? 1 : hovering ? 0.4 : 0.76 + near * 0.24;
    const top = length + near * Math.min(9, length * 0.14) + (hotDay === i ? 5 : 0);
    const gradient = g.createLinearGradient(0, y - top, 0, y);
    gradient.addColorStop(0, `rgba(${color},${alpha})`);
    gradient.addColorStop(1, `rgba(${color},${alpha * 0.26})`);
    g.fillStyle = gradient;
    g.beginPath();
    g.roundRect(x - barWidth / 2, y - top, barWidth, top, barWidth / 2);
    g.fill();
  }

  anim.particles = anim.particles.filter((p) => !(p.out && t > p.t0 + p.d));
  for (const p of anim.particles) {
    const v = clamp((t - p.t0) / p.d);
    let zoom = 1;
    if (p.out) {
      const e = easeIn(v);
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
    const on = p.id !== null && p.id === hotStar;
    const pulse = Math.sin(t / (620 + p.ph * 9) + p.ph);
    const twinkle = still ? 1 : p.r < 3 ? 0.55 + 0.2 * Math.sin(t / 900 + p.ph) : 0.84 + 0.16 * pulse;
    if (!still && p.r > 3 && v === 1) zoom *= 0.95 + 0.07 * pulse;
    if (on) zoom *= 1.6;
    const sprite = sprites.get(p.r)!;
    const d = sprite.size * zoom;
    g.globalAlpha = p.al * (on ? 1 : hovering ? 0.32 : twinkle);
    g.drawImage(sprite.image, p.x - d / 2, p.y - d / 2, d, d);
    g.globalAlpha = 1;
  }

  const arrival = anim.arrival;
  if (arrival && t >= arrival.at) {
    anim.arrival = null;
    onArrive();
    anim.ring = { x: arrival.x, y: arrival.y, t0: t };
  }

  const ring = anim.ring;
  if (ring) {
    const v = clamp((t - ring.t0) / 720);
    if (v >= 1) anim.ring = null;
    else {
      g.strokeStyle = `rgba(${color},${(1 - v) * 0.6})`;
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(ring.x, ring.y, 24 + easeOut(v) * 74, 0, 7);
      g.stroke();
    }
  }
}
