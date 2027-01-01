import { describe, expect, it } from "vitest";
import { HOLE_SHADOW, ORBIT_APEX, orbitY, planetX } from "./familyOrbit";
import { familyRoute, routeLengths, routePoint, type Point } from "./familyRoute";

/** Distância do ponto `p` ao trecho de `a` a `b`. */
function distance(a: Point, b: Point, p: Point) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1);
  const k = Math.max(0, Math.min(1, t));
  return Math.hypot(a[0] + dx * k - p[0], a[1] + dy * k - p[1]);
}

const SEEDS = [0, 1, 2, 7, 33878, 12345, 54321, 99999, ...Array.from({ length: 60 }, (_, i) => i * 1667)];

describe("constelação até o membro", () => {
  it.each([900, 1024, 1280, 1920])(
    "sai do buraco, chega na foto e não cobre as outras (%ipx)",
    (width) => {
      for (let count = 1; count <= 6; count++) {
        const planets = Array.from({ length: count }, (_, i): Point => {
          const x = planetX(i, count, width);
          return [x, orbitY(x, width)];
        });
        planets.forEach(([x, y], goal) => {
          for (const seed of SEEDS) {
            const points = familyRoute(x, width, seed);
            const [from, to] = [points[0], points[points.length - 1]];
            const hole = Math.hypot(from[0] - width / 2, from[1] - ORBIT_APEX);
            expect(hole).toBeGreaterThanOrEqual(HOLE_SHADOW);
            expect(hole).toBeLessThanOrEqual(HOLE_SHADOW + 20);
            expect(Math.sign(from[0] - width / 2)).toBe(Math.sign(x - width / 2));
            const edge = Math.hypot(to[0] - x, to[1] - y);
            expect(edge).toBeGreaterThanOrEqual(25);
            expect(edge).toBeLessThanOrEqual(32);
            points.forEach((p) => expect(p[1]).toBeGreaterThan(0));
            planets.forEach((other, i) => {
              if (i === goal) return;
              for (let k = 1; k < points.length; k++)
                expect(distance(points[k - 1], points[k], other)).toBeGreaterThanOrEqual(25);
            });
          }
        });
      }
    },
  );

  it("mede o caminho e acha o ponto em qualquer fração dele", () => {
    const points: Point[] = [[0, 0], [30, 0], [30, 10]];
    expect(routeLengths(points)).toEqual({ total: 40, at: [0, 0.75, 1] });
    expect(routePoint(points, 0)).toEqual([0, 0]);
    expect(routePoint(points, 0.375)).toEqual([15, 0]);
    expect(routePoint(points, 0.875)).toEqual([30, 5]);
    expect(routePoint(points, 1)).toEqual([30, 10]);
  });
});
