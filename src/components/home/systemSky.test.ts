import { describe, expect, it, vi } from "vitest";
import type { GameCard } from "../../lib/services/api";
import { layoutSystem } from "./homeOrbit";
import type { Point } from "./starRoute";
import {
  createSystemSky,
  drawSystemSky,
  showGame,
  type Selection,
  type SystemBrush,
  type SystemSky,
} from "./systemSky";

const game = (id: number, unlocked = 3) => ({ id, total: 10, unlocked });
const system = (width: number) =>
  layoutSystem(
    [1, 2].map((id) => ({
      band: id,
      game: { id, name: "Jogo " + id, minutes: 600 } as GameCard,
    })),
    width,
  );
const PATH: Point[] = [[500, 300], [650, 260]];

function show(sky: SystemSky, over: Partial<Selection> = {}) {
  const width = over.width ?? 1228;
  showGame(sky, {
    sys: system(width),
    width,
    game: game(1),
    path: PATH,
    now: 1000,
    born: 1000,
    still: false,
    spot: () => ({ x: 800, y: 300, s: 80 }),
    ...over,
  });
}

/** Desenha um quadro num contexto falso e devolve as chamadas que importam. */
function draw(sky: SystemSky, t: number) {
  const calls = { lineTo: vi.fn(), arc: vi.fn() };
  const g = new Proxy<Record<string | symbol, unknown>>(
    { ...calls },
    { get: (target, key) => target[key] ?? (() => {}) },
  );
  const sprite = { image: {} as HTMLCanvasElement, size: 20 };
  const brush = {
    g: g as unknown as CanvasRenderingContext2D,
    dpr: 1,
    color: "0,0,0",
    sprites: new Map([1.7, 5.5, 9].map((r) => [r, sprite])),
  } satisfies SystemBrush;
  drawSystemSky(brush, sky, {
    sys: system(1228),
    width: 1228,
    t,
    born: 0,
    still: false,
    target: { x: 800, y: 300, s: 80 },
    onFlash: () => {},
  });
  return calls;
}

const times = ({ from, hit, ringAt, flashAt }: SystemSky) => ({ from, hit, ringAt, flashAt });

describe("showGame com o mesmo jogo", () => {
  it("preserva os tempos da troca em andamento", () => {
    const sky = createSystemSky();
    show(sky);
    draw(sky, 2900); // as estrelas do primeiro jogo precisam estar visíveis para sair
    show(sky, { game: game(2), now: 3000 });
    const before = times(sky);
    const gone = sky.stars.filter((p) => p.out).length;
    const starts = sky.stars.filter((p) => !p.out).map((p) => p.t0);
    expect(before.ringAt).toBeGreaterThan(0);
    expect(gone).toBeGreaterThan(0);

    show(sky, { game: game(2), now: 3100, width: 900 });
    expect(times(sky)).toEqual(before);
    expect(sky.stars.filter((p) => p.out)).toHaveLength(gone);
    expect(sky.stars.filter((p) => !p.out).map((p) => p.t0)).toEqual(starts);
  });

  it("leva a partida das estrelas em voo para o centro novo", () => {
    const sky = createSystemSky();
    show(sky);
    show(sky, { width: 900, now: 1100 });
    const { cx, cy } = system(900);
    for (const p of sky.stars) expect([p.sx, p.sy]).toEqual([cx, cy]);
  });

  it("acende as conquistas novas sem tirar as estrelas do lugar", () => {
    const sky = createSystemSky();
    show(sky);
    draw(sky, 9000);
    const places = sky.stars.map((p) => [p.x, p.y]);

    show(sky, { game: game(1, 4), now: 9100 });
    draw(sky, 9100);
    expect(sky.stars.map((p) => [p.x, p.y])).toEqual(places);
    expect(sky.stars.filter((p) => p.on)).toHaveLength(4);
  });
});

describe("sem caminho até o jogo", () => {
  it("não traça linha, só o anel de chegada no planeta", () => {
    const sky = createSystemSky();
    show(sky, { path: null });
    const { lineTo, arc } = draw(sky, 9000);
    expect(lineTo).not.toHaveBeenCalled();
    expect(arc.mock.calls.some(([x, y]) => x === 800 && y === 300)).toBe(true);
    expect(sky.stars).toHaveLength(10);
  });

  it("não recolhe a linha que não foi traçada", () => {
    const sky = createSystemSky();
    show(sky, { path: null });
    show(sky, { game: game(2), now: 3000 });
    expect(sky.old).toBeNull();
  });
});
