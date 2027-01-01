import { describe, expect, it } from "vitest";
import { BACK_Y, FRONT_Y, itemLayout, nearest } from "./yearOrbit";

const all = (pos: number, n: number, width = 1280) =>
  Array.from({ length: n }, (_, i) => itemLayout(i, pos, n, width, 30));

describe("volta curta", () => {
  it("vai pelo caminho mais curto a partir de onde estiver", () => {
    expect(nearest(0, 1, 8)).toBe(1);
    expect(nearest(0, 7, 8)).toBe(-1);
    expect(nearest(7, 0, 8)).toBe(8);
    expect(nearest(17.4, 2, 8)).toBe(18);
    expect(nearest(0.4, 0, 3)).toBeCloseTo(0);
  });
});

describe("layout", () => {
  it.each([2, 3, 8, 20])("com %i períodos o escolhido fica no centro e na frente", (n) => {
    const item = all(1, n)[1];
    expect(item.x).toBeCloseTo(640);
    expect(item.y).toBeCloseTo(FRONT_Y);
    expect(item.f).toBeCloseTo(1);
    expect(item.near).toBe(1);
    expect(item.fade).toBe(1);
    expect(item.r).toBe(57);
  });

  it.each([2, 3, 8])("com %i períodos todos ficam à vista", (n) => {
    expect(all(0, n).every((item) => item.fade === 1)).toBe(true);
  });

  it("com 2, o outro fica no fundo, atrás do centro", () => {
    const back = all(0, 2)[1];
    expect(back.x).toBeCloseTo(640);
    expect(back.y).toBeCloseTo(BACK_Y);
  });

  it("com 20 em 1280 mostra no máximo 9", () => {
    for (const pos of [0, 0.3, 0.5, 7.77, 19])
      expect(all(pos, 20).filter((item) => item.fade > 0).length).toBeLessThanOrEqual(9);
  });

  it("abaixo de 1000 mostra no máximo 7", () => {
    expect(all(0, 20, 900).filter((item) => item.fade > 0)).toHaveLength(7);
  });

  it.each([3, 8, 20])("com %i períodos os mais novos ficam à direita", (n) => {
    const items = all(1, n);
    expect(items[2].x).toBeGreaterThan(640);
    expect(items[0].x).toBeLessThan(640);
  });

  it("depois do último a volta emenda no primeiro", () => {
    expect(all(7, 8)[0].x).toBeGreaterThan(640);
  });

  it("limita o raio horizontal", () => {
    for (const item of all(0, 20, 3000)) expect(Math.abs(item.x - 1500)).toBeLessThanOrEqual(480);
  });
});
