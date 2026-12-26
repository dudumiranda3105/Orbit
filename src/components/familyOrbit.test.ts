import { describe, expect, it } from "vitest";
import { horizonPath, mergeMembers, orbitY, planetX } from "./familyOrbit";

const W = 1000;
const all = (n: number, width = W) => Array.from({ length: n }, (_, i) => planetX(i, n, width));

describe("geometria do sistema", () => {
  it("a curva sobe no centro e desce nas pontas", () => {
    expect(orbitY(500, W)).toBe(128);
    expect(orbitY(0, W)).toBe(222);
    expect(orbitY(W, W)).toBe(222);
    expect(orbitY(250, W)).toBeCloseTo(orbitY(750, W));
  });
  it("posiciona de 1 a 6 ou mais membros dos dois lados do centro", () => {
    expect(all(1)).toEqual([340]);
    expect(all(2)).toEqual([340, 660]);
    expect(all(3)).toEqual([58, 340, 660]);
    expect(all(6)).toEqual([58, 199, 340, 660, 801, 942]);
    const eight = all(8);
    eight.forEach((x, i) => expect(x + eight[7 - i]).toBeCloseTo(W));
  });
  it("numa janela larga os planetas ocupam no máximo 1240px, centralizados", () => {
    const wide = all(6, 1920);
    expect(wide[0]).toBeCloseTo(960 - (620 - 58));
    expect(wide[5]).toBeCloseTo(960 + (620 - 58));
    expect(wide[3] - 960).toBeCloseTo(198.4);
  });
  it("o horizonte começa nas pontas do disco e vai até as bordas", () => {
    const d = horizonPath(W);
    expect(d.startsWith(`M416.0 ${orbitY(416, W).toFixed(1)}L`)).toBe(true);
    expect(d).toContain("L0.0 222.0");
    expect(d).toContain(`M584.0 ${orbitY(584, W).toFixed(1)}L`);
    expect(d.endsWith("L1000.0 222.0")).toBe(true);
  });
});

describe("membros já vistos", () => {
  const ana = { steamId: "1", name: "Ana", avatar: null };
  const bia = { steamId: "2", name: "Bia", avatar: "b.jpg" };
  it("une por steamId em ordem de nome e não perde ninguém", () => {
    const first = mergeMembers([], [{ sharedBy: [bia] }, { sharedBy: [ana, bia] }]);
    expect(first).toEqual([ana, bia]);
    expect(mergeMembers(first, [])).toBe(first);
    expect(mergeMembers(first, [{ sharedBy: [ana] }, {}])).toBe(first);
    expect(mergeMembers(first, undefined)).toBe(first);
  });
  it("atualiza nome e foto que mudaram", () => {
    const next = mergeMembers([ana], [{ sharedBy: [{ ...ana, avatar: "a.jpg" }] }]);
    expect(next).toEqual([{ ...ana, avatar: "a.jpg" }]);
  });
});
