// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BigHole, createBigApi } from "./BigHole";

const draw = vi.hoisted(() => vi.fn());
vi.mock("../../ui/webgl/bigHoleGl", () => ({
  BIG_HOLE_ASPECT: 0.64,
  createBigHoleRenderer: () => ({ draw, resize() {}, setColors() {}, dispose() {} }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  draw.mockClear();
});

/** Dá um clarão e devolve o do desenho seguinte. */
function flashed() {
  const api = { current: createBigApi() };
  const view = render(<BigHole shadow={100} inc={0.2} roll={0} api={api} />);
  api.current.flash(1);
  view.rerender(<BigHole shadow={120} inc={0.2} roll={0} api={api} />);
  return draw.mock.lastCall![0].flash;
}

describe("BigHole", () => {
  it("acende no clarão quando há movimento", () => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    expect(flashed()).toBe(1);
  });

  it("ignora o clarão sem movimento, para não ficar aceso", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }) as unknown as MediaQueryList);
    expect(flashed()).toBe(0);
  });
});
