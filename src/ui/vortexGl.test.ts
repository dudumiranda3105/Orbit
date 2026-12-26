import { expect, it } from "vitest";
import { VORTEX_Z, vortexPhase } from "./vortexGl";

const TAU = 2 * Math.PI;
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

it("a volta do tempo não muda o que se vê", () => {
  const wrap = 100 * Math.PI;
  const before = vortexPhase(wrap - 1e-9).t;
  const after = vortexPhase(wrap + 1e-9).t;
  // giro e anel fecham voltas inteiras
  for (const speed of [0.32, 0.5]) near(Math.cos(before * speed), Math.cos(after * speed));
  // o ruído fecha períodos inteiros nas três camadas
  for (const scale of [1, 0.9, 1.3]) near((VORTEX_Z.wrap * scale) % VORTEX_Z.period, 0);
});

it("mantém os números pequenos em sessões longas", () => {
  const { t, tw } = vortexPhase(1e7);
  expect(t).toBeLessThan(100 * Math.PI);
  expect(tw).toBeLessThan(VORTEX_Z.wrap);
  expect(t / TAU).toBeLessThan(50);
});
