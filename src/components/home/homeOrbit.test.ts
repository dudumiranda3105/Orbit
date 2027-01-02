import { describe, expect, it } from "vitest";
import type { GameCard } from "../../lib/services/api";
import {
  clampAngle,
  closedCaption,
  frontIndex,
  layoutSystem,
  pickPlanets,
  playedWhen,
  progressLine,
  ringStep,
  startIndex,
  angleFor,
  moreGroups,
  pageCount,
  pageItems,
  pageText,
} from "./homeOrbit";

// 22 de dezembro de 2026, 15h, no fuso local.
const now = new Date(2026, 11, 22, 15).getTime() / 1000;
const at = (daysBack: number, hour = 10) =>
  new Date(2026, 11, 22 - daysBack, hour).getTime() / 1000;

function game(id: number, over: Partial<GameCard> = {}): GameCard {
  return {
    id,
    name: "Jogo " + id,
    cover: null,
    sources: ["steam"],
    installed: true,
    hidden: false,
    minutes: 600,
    unlocked: 0,
    total: 0,
    complete: false,
    lastPlayed: at(0),
    ...over,
  };
}
const ids = (list: { game: GameCard }[]) => list.map((p) => p.game.id);

describe("pickPlanets", () => {
  it("separa por dias corridos do calendário local", () => {
    const list = [
      game(1, { lastPlayed: at(0, 0) }),
      game(2, { lastPlayed: at(1, 23) }),
      game(3, { lastPlayed: at(7) }),
      game(4, { lastPlayed: at(8) }),
      game(5, { lastPlayed: at(31) }),
      game(6, { lastPlayed: at(32) }),
      game(7, { lastPlayed: null }),
    ];
    expect(pickPlanets(list, now).map((p) => [p.game.id, p.band])).toEqual([
      [1, 0], [2, 1], [3, 1], [4, 2], [5, 2], [6, 3], [7, 3],
    ]);
  });

  it("exige uma hora, ou 5 minutos na última semana", () => {
    const list = [
      game(1),
      game(2, { minutes: 5, lastPlayed: at(7) }),
      game(3, { minutes: 4 }),
      game(4, { minutes: 59, lastPlayed: at(8) }),
      game(5, { minutes: 60, lastPlayed: at(40) }),
    ];
    expect(ids(pickPlanets(list, now))).toEqual([1, 2, 5]);
  });

  it("usa a lista toda quando sobram menos de 3", () => {
    const list = [game(1), game(2, { minutes: 0 }), game(3, { minutes: 1, lastPlayed: null })];
    expect(ids(pickPlanets(list, now))).toEqual([1, 2, 3]);
  });

  it("limita cada faixa a 3, 4, 5 e 5, na ordem recebida", () => {
    const list = [0, 3, 20, 100].flatMap((d, k) =>
      Array.from({ length: 7 }, (_, i) => game(k * 10 + i, { lastPlayed: at(d) })),
    );
    const got = pickPlanets(list, now);
    expect([0, 1, 2, 3].map((k) => got.filter((p) => p.band === k).length)).toEqual([3, 4, 5, 5]);
    expect(ids(got).slice(0, 4)).toEqual([0, 1, 2, 10]);
  });
});

describe("layoutSystem", () => {
  const full = pickPlanets(
    [0, 3, 20, 100].flatMap((d, k) =>
      Array.from({ length: 5 }, (_, i) => game(k * 10 + i, { lastPlayed: at(d), minutes: 9000 })),
    ),
    now,
  );

  it("usa as medidas da prévia", () => {
    const sys = layoutSystem(full, 1228);
    expect([sys.height, sys.cy, sys.R]).toEqual([760, 352, 150]);
    expect(sys.x0).toBeCloseTo(36);
    expect(sys.cx).toBeCloseTo(36 + 150 * 2.1);
    expect(sys.radii[0]).toBeCloseTo(150 * 2.42);
    expect(sys.radii[3]).toBeCloseTo(36 + 1156 - 62 - sys.cx);
  });

  it.each([900, 1228, 1848])("não sobrepõe planetas da mesma faixa em %ipx", (width) => {
    const sys = layoutSystem(full, width);
    const points = sys.planets.map((p) => ({
      ...p,
      x: sys.cx + p.r * Math.cos(p.a),
      y: sys.cy + p.r * Math.sin(p.a),
    }));
    for (const p of points) {
      expect(p.y - p.s / 2).toBeGreaterThanOrEqual(0);
      expect(p.y + p.s / 2 + 30).toBeLessThanOrEqual(sys.height);
      expect(p.x + p.s / 2).toBeLessThanOrEqual(width);
      for (const q of points)
        if (p !== q && p.band === q.band)
          expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual((p.s + q.s) / 2 + 30);
    }
  });

  it("dá mais tamanho a quem tem mais horas e não quebra com zero minuto", () => {
    const sys = layoutSystem(
      pickPlanets([game(1, { minutes: 6000 }), game(2, { minutes: 0 })], now),
      1228,
    );
    expect(sys.planets[0].s).toBeGreaterThan(sys.planets[1].s);
    const zero = layoutSystem(pickPlanets([game(1, { minutes: 0 })], now), 1228);
    expect(Number.isFinite(zero.planets[0].s)).toBe(true);
  });

  it("só dá rótulo às faixas com planetas, mas mantém as quatro órbitas", () => {
    const sys = layoutSystem(pickPlanets([game(1)], now), 1228);
    expect(sys.radii).toHaveLength(4);
    expect(sys.bands.map((b) => b.label)).toEqual(["Hoje"]);
  });
});

describe("textos", () => {
  it("diz quando foi jogado", () => {
    expect(playedWhen(at(0), now)).toBe("hoje");
    expect(playedWhen(at(1), now)).toBe("ontem");
    expect(playedWhen(at(6), now)).toBe("há 6 dias");
    expect(playedWhen(at(9), now)).toBe("13 de dezembro");
    expect(playedWhen(new Date(2025, 2, 3).getTime() / 1000, now)).toBe("3 de março de 2025");
  });

  it("resume o progresso", () => {
    expect(progressLine(17, 32)).toBe("17 de 32, faltam 15");
    expect(progressLine(31, 32)).toBe("31 de 32, falta 1");
    expect(progressLine(32, 32)).toBe("Órbita fechada");
    expect(progressLine(0, 0)).toBe("Sem conquistas");
  });

  it("monta a legenda das órbitas fechadas", () => {
    expect(closedCaption(at(2), 100, 120, now)).toBe("Fechado há 2 dias, com 100 conquistas em 2 h");
    expect(closedCaption(at(9), 100, 120, now)).toBe(
      "Fechado em 13 de dezembro, com 100 conquistas em 2 h",
    );
    expect(closedCaption(new Date(2025, 11, 13).getTime() / 1000, 1, 0, now)).toBe(
      "Fechado em 13 de dezembro de 2025, com 1 conquista",
    );
    expect(closedCaption(null, 100, 120, now)).toBe("100 conquistas em 2 h");
  });
});

describe("anel", () => {
  it("fecha o círculo com 7 ou mais e faz leque de 28 graus abaixo disso", () => {
    expect(ringStep(7)).toBeCloseTo(360 / 7);
    expect(ringStep(24)).toBe(15);
    expect(ringStep(3)).toBe(28);
    expect(startIndex(3)).toBe(1);
    expect(startIndex(6)).toBe(2);
    expect(startIndex(1)).toBe(0);
    expect(startIndex(9)).toBe(0);
  });

  it("acha a capa da frente", () => {
    expect(frontIndex(0, 45, 8)).toBe(0);
    expect(frontIndex(-45, 45, 8)).toBe(1);
    expect(frontIndex(45, 45, 8)).toBe(7);
    expect(frontIndex(-28, 28, 3)).toBe(1);
    expect(frontIndex(200, 28, 3)).toBe(0);
    expect(frontIndex(-500, 28, 3)).toBe(2);
  });

  it("gira pelo caminho mais curto no círculo e direto no leque", () => {
    expect(angleFor(7, 0, 45, 8)).toBe(45);
    expect(angleFor(1, -360, 45, 8)).toBe(-405);
    expect(angleFor(2, 0, 28, 3)).toBe(-56);
  });

  it("limita o leque às pontas", () => {
    expect(clampAngle(50, 28, 3)).toBe(0);
    expect(clampAngle(-90, 28, 3)).toBe(-56);
    expect(clampAngle(-10, 28, 3)).toBe(-10);
    expect(clampAngle(999, 45, 8)).toBe(999);
  });
});

describe("grupos de órbitas fechadas", () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

  it.each([
    [0, 0],
    [1, 1],
    [20, 1],
    [21, 2],
    [67, 4],
  ])("divide %i jogos em %i grupos de até 20", (n, pages) => {
    expect(pageCount(n)).toBe(pages);
    const all = Array.from({ length: pages }, (_, p) => pageItems(list(n), p)).flat();
    expect(all).toEqual(list(n));
  });

  it("diz qual fatia está à vista", () => {
    expect(pageText(0, 1)).toBe("1 de 1");
    expect(pageText(0, 20)).toBe("1 a 20 de 20");
    expect(pageText(1, 67)).toBe("21 a 40 de 67");
    expect(pageText(1, 21)).toBe("21 de 21");
  });

  it("oferece o próximo grupo e, no último, voltar ao começo", () => {
    expect(moreGroups(0, 67)).toBe("Ver mais 20");
    expect(moreGroups(2, 67)).toBe("Ver mais 7");
    expect(moreGroups(3, 67)).toBe("Voltar ao começo");
    expect(moreGroups(0, 21)).toBe("Ver mais 1");
  });
});
