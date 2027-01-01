/** Geometria do carrossel em órbita dos períodos: a elipse vista de lado. */

/** Altura do fundo da elipse, raio vertical e altura da frente, em px. */
export const BACK_Y = 40;
export const RY = 44;
export const FRONT_Y = BACK_Y + 2 * RY;
export const STAGE_HEIGHT = 226;
/** Raio horizontal: fração da largura, com teto em px. */
export const RX_MAX = 480;
export const RX_RATIO = 0.4;
/** Buracos à vista numa volta, e abaixo de `NARROW` px. */
export const SLOTS = 9;
export const SLOTS_NARROW = 7;
export const NARROW = 1000;
/** Quanto afasta os vizinhos para as laterais. */
export const WARP = 0.15;
export const ACTIVE_RADIUS = 57;
/** Duração do giro até o ano escolhido, em ms. */
export const TURN_MS = 850;

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const mix = (a: number, b: number, v: number) => a + (b - a) * v;

/** Leva `v` para [-n/2, n/2). */
const wrap = (v: number, n: number) => v - n * Math.floor((v + n / 2) / n);

export const wrapItem = (i: number, n: number) => ((i % n) + n) % n;

/** Posição do item `i` mais perto de `pos`. */
export const nearest = (pos: number, i: number, n: number) => pos + wrap(i - pos, n);

export const radiusX = (width: number) => Math.min(RX_MAX, width * RX_RATIO);

const slotsFor = (width: number) => (width < NARROW ? SLOTS_NARROW : SLOTS);

/** Ângulo entre dois itens vizinhos, em radianos. */
export const stepFor = (n: number, width: number) => (2 * Math.PI) / Math.min(n, slotsFor(width));

/** Onde fica o item `i` com `pos` na frente; `size` é o raio dele fora da frente. */
export function itemLayout(i: number, pos: number, n: number, width: number, size: number) {
  const d = wrap(i - pos, n);
  const slots = slotsFor(width);
  // Com mais itens que lugares, a troca de lado acontece escondida atrás.
  const fade = n <= slots ? 1 : clamp((slots / 2 - Math.abs(d)) * 2);
  const raw = d * stepFor(n, width);
  const a = raw - WARP * Math.sin(2 * raw);
  const f = (1 + Math.cos(a)) / 2;
  const t = clamp(1 - Math.abs(d));
  const near = t * t * (3 - 2 * t);
  return {
    x: width / 2 + radiusX(width) * Math.sin(a),
    y: BACK_Y + RY * (1 + Math.cos(a)),
    f,
    fade,
    near,
    r: mix(size * (0.62 + 0.38 * f), ACTIVE_RADIUS, near) * fade,
  };
}
