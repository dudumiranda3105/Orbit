// Geometria do aviso de conquista: um horizonte feito de estrelas ligadas.
export const CARD_W = 384;
export const CARD_H = 148;
const RADIUS = 1180;
const TOP = 97;
const MARGIN = 14;
const MAX_STARS = 26;

export type Point = [number, number];

/** Altura do arco do horizonte em um x do cartão. */
export function horizonY(x: number) {
  return TOP + RADIUS - Math.sqrt(RADIUS * RADIUS - (x - CARD_W / 2) ** 2);
}

/** Área do chão, abaixo do arco. */
export const GROUND_PATH = `M0 ${horizonY(0)}A${RADIUS} ${RADIUS} 0 0 1 ${CARD_W} ${horizonY(0)}V${CARD_H}H0Z`;

// sorteio fixo: o mesmo jogo desenha sempre o mesmo céu
const rnd = (i: number) => {
  const v = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
};

/** `lit` é quantas estrelas acendem; a última delas é a nova. Total 0: céu só decorativo. */
export function toastSky(unlocked: number, total: number) {
  const count = total > 0 ? Math.max(2, Math.min(total, MAX_STARS)) : MAX_STARS;
  let lit = 0;
  if (total > 0) {
    // só a última conquista pode fechar o horizonte
    const max = unlocked >= total ? count : count - 1;
    lit = Math.max(1, Math.min(max, Math.round((unlocked / total) * count)));
  }
  const stars = Array.from({ length: count }, (_, i): Point => {
    const x = MARGIN + (i * (CARD_W - 2 * MARGIN)) / (count - 1);
    const jitter = i === lit - 1 ? 0 : (rnd(i * 3 + total) - 0.5) * 13;
    return [x, horizonY(x) + jitter];
  });
  return { stars, lit };
}

export const linePath = (points: Point[]) =>
  points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

/** Rastro que entra pela esquerda e para na estrela nova. */
export const cometPath = ([x, y]: Point) =>
  `path("M-60 ${(y - 74).toFixed(0)}Q${(x * 0.55).toFixed(0)} ${(y - 66).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)}")`;
