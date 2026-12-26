import { describe, expect, it } from "vitest";
import { CARD_H, CARD_W, cometPath, horizonY, toastSky } from "./toastSky";

describe("toastSky", () => {
  it("usa de 2 a 26 estrelas", () => {
    for (const [total, stars] of [[1, 2], [2, 2], [26, 26], [27, 26], [500, 26]]) {
      expect(toastSky(total, total).stars).toHaveLength(stars);
    }
  });

  it("acende a proporção conquistada, com ao menos a nova", () => {
    for (const total of [1, 2, 26, 27, 500]) {
      const { stars, lit } = toastSky(total, total);
      expect(lit).toBe(stars.length);
      expect(toastSky(0, total).lit).toBe(1);
    }
    expect(toastSky(13, 26).lit).toBe(13);
    expect(toastSky(250, 500).lit).toBe(13);
    expect(toastSky(900, 500).lit).toBe(26);
  });

  it("não fecha o horizonte antes da última conquista", () => {
    expect(toastSky(499, 500).lit).toBe(25);
    expect(toastSky(26, 27).lit).toBe(25);
  });

  it("sem total o horizonte é só decorativo", () => {
    const { stars, lit } = toastSky(0, 0);
    expect(stars).toHaveLength(26);
    expect(lit).toBe(0);
  });

  it("espalha as estrelas no cartão, com a nova bem em cima do arco", () => {
    const { stars, lit } = toastSky(26, 44);
    expect(stars[0][0]).toBe(14);
    expect(stars[25][0]).toBe(CARD_W - 14);
    stars.forEach(([x, y], i) => {
      if (i) expect(x).toBeGreaterThan(stars[i - 1][0]);
      expect(Math.abs(y - horizonY(x))).toBeLessThanOrEqual(6.5);
      expect(y).toBeLessThan(CARD_H);
    });
    const [x, y] = stars[lit - 1];
    expect(y).toBe(horizonY(x));
    expect(horizonY(CARD_W / 2)).toBe(97);
  });

  it("o cometa termina na estrela nova", () => {
    expect(cometPath([200, 100])).toBe('path("M-60 26Q110 34 200 100")');
  });
});
