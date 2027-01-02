import { describe, expect, it } from "vitest";
import type { GameCard } from "../../lib/services/api";
import { layoutSystem, pickPlanets, type SystemLayout } from "./homeOrbit";
import { nameWidth, starRoute, type Point } from "./starRoute";

const now = new Date(2026, 11, 22, 15).getTime() / 1000;
const NAMES = [
  "Hades", "Hollow Knight", "Satisfactory", "The Witcher 3: Wild Hunt", "Celeste",
  "Stardew Valley", "Elden Ring", "Vampire Survivors", "Baldur's Gate 3",
];

/** `counts` é quantos jogos há em cada faixa (no máximo 3, 4, 5 e 5). */
function layout(counts: number[], width: number, seed: number) {
  const games = [0, 3, 20, 100].flatMap((daysBack, band) =>
    Array.from({ length: counts[band] }, (_, i): GameCard => {
      const n = band * 10 + i + seed;
      return {
        id: band * 10 + i,
        name: NAMES[n % NAMES.length],
        cover: null,
        sources: ["steam"],
        installed: true,
        hidden: false,
        minutes: 100 + ((n * 2741) % 9000),
        unlocked: 1,
        total: 10,
        complete: false,
        lastPlayed: now - daysBack * 86400,
      };
    }),
  );
  return layoutSystem(pickPlanets(games, now), width);
}

const home = (sys: SystemLayout, p: SystemLayout["planets"][number]): Point => [
  sys.cx + p.r * Math.cos(p.a),
  sys.cy + p.r * Math.sin(p.a),
];

/** O que a linha (centro, pontos, planeta) atravessa. */
function crossed(sys: SystemLayout, width: number, id: number, route: Point[]) {
  const goal = sys.planets.find((p) => p.game.id === id)!;
  const line: Point[] = [[sys.cx, sys.cy], ...route, home(sys, goal)];
  const hits = new Set<string>();
  line.slice(1).forEach((b, i) => {
    const a = line[i];
    for (let k = 0; k <= 200; k++) {
      const x = a[0] + ((b[0] - a[0]) * k) / 200;
      const y = a[1] + ((b[1] - a[1]) * k) / 200;
      for (const o of sys.planets) {
        const [ox, oy] = home(sys, o);
        if (o !== goal && Math.hypot(x - ox, y - oy) < o.s / 2 + 4) hits.add(o.game.name);
        else if (
          Math.abs(x - ox) < nameWidth(o.game.name) / 2 &&
          y > oy + o.s / 2 + 6 &&
          y < oy + o.s / 2 + 26
        )
          hits.add("nome de " + o.game.name);
      }
      if (x < sys.x0 + (width <= 1060 ? 560 : 775) && y < 100) hits.add("título");
    }
  });
  return [...hits];
}

/**
 * Teto de rotas sem caminho, em fração. Estes layouts são quase cheios: em 860 perdem mais (4,6%)
 * que os sorteados (1,5%), porque há jogo embaixo do título.
 */
const WIDTHS = [
  [860, 0.06],
  [900, 0.01],
  [1228, 0.01],
  [1848, 0],
];

const COUNTS = [
  [3, 4, 5, 5],
  [3, 4, 5, 4],
  [2, 4, 5, 4],
  [3, 3, 4, 4],
  [1, 4, 5, 3],
  [3, 4, 5, 0],
];

describe("starRoute", () => {
  it.each(WIDTHS)(
    "não cruza outro planeta nem o nome de um jogo em %ipx",
    (width, maxLost) => {
      const hits: string[] = [];
      let total = 0;
      let lost = 0;
      for (let seed = 0; seed < 30; seed++) {
        const counts = COUNTS[seed % COUNTS.length];
        const sys = layout(counts, width, seed);
        for (const p of sys.planets) {
          const route = starRoute(sys, width, p.game.id);
          total++;
          // Sem caminho nada é traçado; vazia é a reta, que também se confere.
          if (!route) {
            lost++;
            continue;
          }
          for (const hit of crossed(sys, width, p.game.id, route))
            hits.push(`${seed}/${p.game.id} ${p.game.name}: ${hit}`);
        }
      }
      expect(hits).toEqual([]);
      expect(lost).toBeLessThanOrEqual(total * maxLost);
    },
    30000,
  );

  it("devolve null para um jogo que não está no sistema", () => {
    expect(starRoute(layout([1, 0, 0, 0], 1228, 0), 1228, 999)).toBeNull();
  });

  it("distingue a reta livre de não haver caminho", () => {
    const sys = layout([1, 0, 0, 0], 1228, 0);
    expect(starRoute(sys, 1228, 0)).toEqual([]);
    // Um jogo tapado por outro no mesmo lugar não tem como ser alcançado.
    const [only] = sys.planets;
    const covered = { ...only, game: { ...only.game, id: 1 } };
    expect(starRoute({ ...sys, planets: [only, covered] }, 1228, 0)).toBeNull();
  });

  it("guarda o caminho por layout e jogo", () => {
    const sys = layout([3, 4, 5, 5], 1228, 0);
    const first = starRoute(sys, 1228, 0);
    expect(starRoute(sys, 1228, 0)).toBe(first);
    expect(starRoute(layout([3, 4, 5, 5], 1228, 0), 1228, 0)).not.toBe(first);
  });
});
