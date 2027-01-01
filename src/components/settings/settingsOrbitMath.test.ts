import { expect, it } from "vitest";
import { orbitHeight, orbitPosition } from "./settingsOrbitMath";

it("põe a lua do meio no ponto mais à direita e espelha as outras", () => {
  expect(orbitPosition(3, 7, 560)).toEqual({ x: 92, y: 280 });
  const first = orbitPosition(0, 7, 560);
  const last = orbitPosition(6, 7, 560);
  expect(first.y + last.y).toBeCloseTo(560);
  expect(first.x).toBeCloseTo(last.x);
});

it("distribui 6 luas no mesmo arco que 7", () => {
  expect(orbitPosition(0, 6, 560).y).toBeCloseTo(orbitPosition(0, 7, 560).y);
  expect(orbitPosition(5, 6, 560).y).toBeCloseTo(orbitPosition(6, 7, 560).y);
});

it("encolhe com a janela sem cortar nem sobrepor as luas", () => {
  expect(orbitHeight(1080)).toBe(560);
  expect(orbitHeight(620)).toBe(420);
  expect(orbitHeight(300)).toBe(380);
  const ys = Array.from({ length: 7 }, (_, i) => orbitPosition(i, 7, 380).y);
  expect(ys[0]).toBeGreaterThan(24);
  expect(ys[6]).toBeLessThan(356);
  // as luas têm 40px em janela baixa
  ys.slice(1).forEach((y, i) => expect(y - ys[i]).toBeGreaterThan(44));
});
