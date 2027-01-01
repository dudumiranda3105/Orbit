/** A constelação do buraco negro até um membro, passando sempre acima das outras fotos. */
import { ORBIT_APEX, orbitY } from "./familyOrbit";
import { noise, type Point } from "../home/starRoute";

export type { Point };

/**
 * Os pontos do caminho até o membro em `x`: a borda do buraco, uma estrela a cada ~74px,
 * alternando alta e baixa, e a borda de cima da foto.
 */
export function familyRoute(x: number, width: number, seed: number): Point[] {
  const middle = width / 2;
  const side = x < middle ? -1 : 1;
  const start = middle + side * 40;
  const distance = Math.abs(x - start);
  const stars = Math.max(2, Math.round(distance / 74));
  const points: Point[] = [[start, ORBIT_APEX - 45]];
  for (let i = 1; i <= stars; i++) {
    const along = (i - 0.15 + noise(seed + i) * 0.22) / (stars + 1);
    const px = start + side * distance * along;
    const height = (i % 2 ? 84 : 52) + noise(seed * 3 + i) * 12;
    points.push([px, orbitY(px, width) - height]);
  }
  points.push([x, orbitY(x, width) - 31]);
  return points;
}

/** Comprimento do caminho e a fração dele em que fica cada ponto. */
export function routeLengths(points: Point[]) {
  let total = 0;
  const lengths = points.map((p, i) => {
    if (i) total += Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]);
    return total;
  });
  return { total, at: lengths.map((length) => length / (total || 1)) };
}

/** O ponto do caminho na fração `progress` do comprimento. */
export function routePoint(points: Point[], progress: number): Point {
  const { at } = routeLengths(points);
  const i = at.findIndex((fraction, k) => k > 0 && fraction >= progress);
  if (i < 0) return points[points.length - 1];
  const k = (progress - at[i - 1]) / (at[i] - at[i - 1] || 1);
  const [a, b] = [points[i - 1], points[i]];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}
