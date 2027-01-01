// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FamilySky } from "./FamilySky";

/** As estrelas do último quadro: posição e opacidade de cada `arc`. */
let drawn: { at: string; alpha: number }[] = [];

beforeEach(() => {
  const context = {
    globalAlpha: 1,
    setTransform() {},
    clearRect: () => (drawn = []),
    beginPath() {},
    fill() {},
    arc(x: number, y: number) {
      drawn.push({ at: `${x.toFixed(2)} ${y.toFixed(2)}`, alpha: this.globalAlpha });
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const sky = (selected: string | null, focus = 640, count = 240) => (
  <FamilySky width={1280} count={count} selected={selected} focus={focus} />
);
const places = () => drawn.map((star) => star.at);

it("sem movimento desenha no máximo uma estrela por jogo", () => {
  render(sky("1", 300, 20));
  const visible = drawn.filter((star) => star.alpha > 0).length;
  expect(visible).toBeGreaterThan(0);
  expect(visible).toBeLessThanOrEqual(20);
});

it("acompanha quando só o lugar do escolhido muda", () => {
  const view = render(sky("1", 300));
  const before = places();
  view.rerender(sky("1", 900));
  expect(places()).not.toEqual(before);
});

it("numa troca seguida de outra, a estrela parte de onde está desenhada", () => {
  // com movimento e o relógio parado: toda troca é vista no seu primeiro instante
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(performance, "now").mockReturnValue(1000);
  const view = render(sky("1", 300));
  // o céu já assentado no primeiro membro
  const settled = places();
  view.rerender(sky("2", 900));
  expect(places()).toEqual(settled);
  view.rerender(sky("3", 500));
  expect(places()).toEqual(settled);
});
