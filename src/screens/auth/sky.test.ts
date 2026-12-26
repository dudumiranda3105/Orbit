// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createSky, drawSky, type SkyScene } from "./sky";

const colors = { accent: "#7b5cd6", accentText: "#ab96f2", accentHi: "#e6dcff", planet: "#050409" };
const scene: SkyScene = { start: 180, target: 150, marks: [0, 52, 102], done: 1, games: 40, ready: false, follow: false };

/** Canvas falso: aceita qualquer chamada e guarda o que foi pintado. */
function fakeContext() {
  const fills: string[] = [];
  const calls: Record<string, number> = {};
  const gradient = { addColorStop: vi.fn() };
  const state: Record<string, unknown> = {};
  const g = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        calls[key] = (calls[key] ?? 0) + 1;
        if (key === "fill") fills.push(String(target.fillStyle));
        if (args.some((a) => typeof a === "number" && !Number.isFinite(a))) throw new Error(key + " com número inválido");
        return key.startsWith("create") ? gradient : undefined;
      };
    },
  });
  return { g: g as unknown as CanvasRenderingContext2D, fills, calls };
}

afterEach(() => vi.restoreAllMocks());

function setup() {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => fakeContext().g) as never);
  return fakeContext();
}

it("em movimento a luz corre até a estrela e o planeta gira", () => {
  const { g, fills, calls } = setup();
  const sky = createSky();
  for (let i = 0; i < 120; i++) drawSky(g, 1280, 800, i * 16, 16, colors, sky, scene, false);
  expect(sky.light).toBe(150);
  expect(sky.spin).toBeGreaterThan(0);
  expect(fills).toContain("#050409");
  expect(calls.arc).toBeGreaterThan(0);
});

it("parado vai direto ao destino, sem giro, onda nem faíscas", () => {
  const { g } = setup();
  const sky = createSky();
  drawSky(g, 1280, 800, 5000, 0, colors, sky, { ...scene, target: 360, ready: true, follow: true }, true);
  expect(sky.light).toBe(360);
  expect(sky.ready).toBe(1);
  expect(sky.spin).toBe(0);
  expect(sky.wave).toBe(9);
  expect(sky.sparks).toEqual([]);
});
