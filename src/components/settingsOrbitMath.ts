/** Raio do arco e posição horizontal do ponto mais à direita, na altura cheia. */
const FULL_HEIGHT = 560;
const FULL_RADIUS = 430;
export const ORBIT_X = 92;
// Abertura entre a primeira e a última lua: a mesma com 6 ou 7.
const SPREAD = 57.6;

/** Altura da órbita para a janela: cabe inteira mesmo antes de rolar (ela começa uns 200 px abaixo). */
export function orbitHeight(windowHeight: number) {
  return Math.max(380, Math.min(FULL_HEIGHT, windowHeight - 200));
}

export function orbitRadius(height: number) {
  return (height * FULL_RADIUS) / FULL_HEIGHT;
}

/** Centro da lua `index` (aceita meios passos, usados nas pontas do arco). */
export function orbitPosition(index: number, count: number, height: number) {
  const radius = orbitRadius(height);
  const angle =
    ((index - (count - 1) / 2) * (SPREAD / (count - 1)) * Math.PI) / 180;
  return {
    x: radius * Math.cos(angle) - radius + ORBIT_X,
    y: height / 2 + radius * Math.sin(angle),
  };
}
