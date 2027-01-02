// @vitest-environment jsdom
import { createRef, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { YearHoles, type HoleApi } from "./YearHoles";
import { createSkyAnim, drawSky, transition, type Brush } from "./skyCanvas";
import { FRONT_Y, TURN_MS } from "./yearOrbit";

const gl = vi.hoisted(() => ({ draw: vi.fn() }));
vi.mock("../../ui/webgl/blackHoleGl", () => ({
  cssRgb: () => [1, 1, 1],
  createHoleRenderer: () => ({ resize() {}, setColors() {}, dispose() {}, draw: gl.draw }),
}));

let clock = 0;
beforeEach(() => {
  clock = 0;
  gl.draw.mockClear();
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const list = (n: number) => Array.from({ length: n }, (_, i) => ({ year: 2020 + i, count: i + 1 }));

function Controlled({ n, start, onSelect }: { n: number; start: number; onSelect: (y: number) => void }) {
  const [active, setActive] = useState(start);
  return (
    <YearHoles
      years={list(n)}
      active={active}
      api={createRef<HoleApi>()}
      onSelect={(year) => {
        onSelect(year);
        setActive(year);
      }}
    />
  );
}
function mount(n = 4, start = 2022) {
  const onSelect = vi.fn();
  render(<Controlled n={n} start={start} onSelect={onSelect} />);
  return onSelect;
}
const year = (y: number) => document.querySelector<HTMLButtonElement>(`button[data-year="${y}"]`)!;
const pressed = () => document.querySelector("[aria-pressed=true]")!.getAttribute("data-year");
const group = () => screen.getByRole("group", { name: "Período" });
const arrow = (name: string) => screen.getByRole("button", { name });
/** Arrasta `dx` px e solta parado (sem inércia). */
function drag(el: Element, dx: number) {
  fireEvent.pointerDown(el, { button: 0, clientX: 600, pointerId: 1 });
  clock += 20;
  fireEvent.pointerMove(el, { clientX: 600 + dx, pointerId: 1 });
  clock += 500;
  fireEvent.pointerUp(el, { clientX: 600 + dx, pointerId: 1 });
  fireEvent.click(el);
}

describe("YearHoles", () => {
  it("escolhe o ano no clique e o leva para a frente", () => {
    const onSelect = mount();
    fireEvent.click(screen.getByRole("button", { name: "2020, 1 conquista" }));
    expect(onSelect).toHaveBeenCalledWith(2020);
    expect(pressed()).toBe("2020");
    // 1228 de largura: o centro é 614.
    expect(year(2020).style.transform).toContain("translate(614px,");
    expect(parseFloat(year(2020).style.transform.split(", ")[1])).toBeCloseTo(FRONT_Y - 57);
  });

  it("anda com as setas do teclado, dando a volta e levando o foco", () => {
    mount();
    year(2022).focus();
    fireEvent.keyDown(year(2022), { key: "ArrowRight" });
    expect(pressed()).toBe("2023");
    expect(document.activeElement).toBe(year(2023));
    fireEvent.keyDown(year(2023), { key: "ArrowRight" });
    expect(pressed()).toBe("2020");
    expect(document.activeElement).toBe(year(2020));
    fireEvent.keyDown(year(2020), { key: "ArrowLeft" });
    expect(pressed()).toBe("2023");
  });

  it("sem foco num ano, as setas do teclado não movem o foco", () => {
    mount();
    fireEvent.keyDown(group(), { key: "ArrowLeft" });
    expect(pressed()).toBe("2021");
    expect(document.activeElement).toBe(document.body);
  });

  it("os botões de seta dão a volta", () => {
    mount(3, 2020);
    fireEvent.click(arrow("Período anterior"));
    expect(pressed()).toBe("2022");
    fireEvent.click(arrow("Próximo período"));
    expect(pressed()).toBe("2020");
  });

  it("o arraste escolhe o vizinho e não clica no ano de onde partiu", () => {
    const onSelect = mount();
    drag(year(2023), 220);
    expect(onSelect.mock.calls).toEqual([[2021]]);
    expect(pressed()).toBe("2021");
  });

  it("um movimento curto continua sendo clique", () => {
    const onSelect = mount();
    drag(year(2023), 4);
    expect(onSelect.mock.calls).toEqual([[2023]]);
  });

  it("um toque rápido leva no máximo 2 itens além", () => {
    const onSelect = mount(20, 2030);
    const el = year(2030);
    fireEvent.pointerDown(el, { button: 0, clientX: 600, pointerId: 1 });
    clock += 16;
    fireEvent.pointerMove(el, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 100, pointerId: 1 });
    // 500px são cerca de 2 itens de arraste, mais 2 de inércia.
    expect(onSelect.mock.calls).toEqual([[2034]]);
  });

  it("arraste cancelado volta ao escolhido", () => {
    const onSelect = mount();
    const before = year(2022).style.transform;
    fireEvent.pointerDown(year(2022), { button: 0, clientX: 600, pointerId: 1 });
    fireEvent.pointerMove(year(2022), { clientX: 900, pointerId: 1 });
    expect(year(2022).style.transform).not.toBe(before);
    fireEvent.pointerCancel(year(2022), { pointerId: 1 });
    expect(year(2022).style.transform).toBe(before);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("com 2 períodos não tem botões de seta", () => {
    mount(2, 2021);
    expect(screen.queryByRole("button", { name: "Período anterior" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Próximo período" })).toBeNull();
  });

  it("esconde quem passa do fundo", () => {
    mount(20, 2030);
    const shown = [...document.querySelectorAll<HTMLElement>("button[data-year]")].filter(
      (b) => b.style.visibility !== "hidden",
    );
    expect(shown).toHaveLength(9);
  });

  it("some com a quantidade dos itens da metade de trás, sem tirar o ano", () => {
    mount(8, 2023);
    const qty = (y: number) => year(y).querySelector("small")!.style.opacity;
    expect(qty(2023)).toBe("1");
    expect(qty(2025)).toBe("1"); // de lado
    expect(qty(2026)).toBe("0"); // atrás
    expect(qty(2027)).toBe("0");
    expect(year(2027).querySelector("b")!.parentElement!.style.opacity).not.toBe("0");
    expect(year(2027).getAttribute("aria-label")).toBe("2027, 8 conquistas");
  });

  it("limita o arraste por item com poucos períodos", () => {
    const onSelect = mount(2, 2021);
    drag(year(2021), 130);
    expect(onSelect.mock.calls).toEqual([[2020]]);
  });

  it.each([3, 4])("com %i períodos a inércia não passa da meia volta", (n) => {
    const onSelect = mount(n, 2022);
    const el = year(2022);
    fireEvent.pointerDown(el, { button: 0, clientX: 600, pointerId: 1 });
    clock += 16;
    fireEvent.pointerMove(el, { clientX: 500, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 500, pointerId: 1 });
    expect(onSelect.mock.calls).toEqual([[n === 3 ? 2020 : 2023]]);
  });

  it("ignora outro ponteiro durante o arraste", () => {
    const onSelect = mount();
    const el = year(2022);
    const before = el.style.transform;
    fireEvent.pointerDown(el, { button: 0, clientX: 600, pointerId: 1 });
    fireEvent.pointerDown(el, { button: 0, clientX: 100, pointerId: 2 });
    fireEvent.pointerMove(el, { clientX: 900, pointerId: 2 });
    fireEvent.pointerUp(el, { pointerId: 2 });
    fireEvent.pointerCancel(el, { pointerId: 2 });
    expect(el.style.transform).toBe(before);
    fireEvent.pointerMove(el, { clientX: 700, pointerId: 1 });
    expect(el.style.transform).not.toBe(before);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("o focado que vai para o fundo some ao perder o foco", () => {
    mount(20, 2030);
    year(2030).focus();
    fireEvent.click(year(2020));
    expect(year(2030).style.visibility).toBe("");
    act(() => year(2020).focus());
    expect(year(2030).style.visibility).toBe("hidden");
  });

  it("ao soltar o arraste, tira o foco do item escondido", () => {
    mount(20, 2030);
    year(2020).style.visibility = "";
    fireEvent.click(year(2034));
    year(2030).focus();
    fireEvent.click(year(2038));
    expect(document.activeElement).toBe(year(2030));
    drag(year(2038), -20);
    expect(document.activeElement).toBe(year(2038));
    expect(year(2030).style.visibility).toBe("hidden");
  });

  it("sem laço, quantidades novas repintam o canvas", () => {
    const view = render(<YearHoles years={list(4)} active={2022} api={createRef()} onSelect={() => {}} />);
    gl.draw.mockClear();
    const more = list(4).map((y) => ({ ...y, count: y.count * 3 + 1 }));
    view.rerender(<YearHoles years={more} active={2022} api={createRef()} onSelect={() => {}} />);
    expect(gl.draw).toHaveBeenCalled();
  });
});

describe("YearHoles animado", () => {
  let queue = new Map<number, FrameRequestCallback>();
  let next = 0;
  beforeEach(() => {
    queue = new Map();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      queue.set(++next, cb);
      return next;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => queue.delete(id));
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private notify: (entries: { isIntersecting: boolean }[]) => void) {}
        observe() {
          this.notify([{ isIntersecting: true }]);
        }
        disconnect() {}
      },
    );
  });
  /** Roda os quadros de 16 em 16 ms até passar `ms`. */
  const run = (ms: number) => {
    for (const end = clock + ms; clock < end; ) {
      clock = Math.min(end, clock + 16);
      const frames = [...queue.values()];
      queue.clear();
      frames.forEach((cb) => cb(clock));
    }
  };
  const x = (y: number) => parseFloat(year(y).style.transform.slice("translate(".length));

  it("o giro chega em TURN_MS", () => {
    mount(8, 2023);
    run(100);
    fireEvent.click(year(2025));
    run(TURN_MS - 120);
    expect(x(2025)).toBeGreaterThan(614.5);
    run(120);
    expect(x(2025)).toBeCloseTo(614);
  });

  it("uma troca rápida parte de onde está e termina na última", () => {
    mount(8, 2023);
    run(100);
    fireEvent.click(year(2025));
    run(400);
    const middle = x(2021);
    fireEvent.click(year(2021));
    run(16);
    expect(Math.abs(x(2021) - middle)).toBeLessThan(10);
    run(TURN_MS);
    expect(x(2021)).toBeCloseTo(614);
  });

  it("lista nova no meio do giro vai direto ao lugar", () => {
    const api = createRef<HoleApi>();
    const show = (n: number, active: number) => (
      <YearHoles years={list(n)} active={active} api={api} onSelect={() => {}} />
    );
    const view = render(show(8, 2023));
    run(100);
    view.rerender(show(8, 2026));
    run(300);
    view.rerender(show(6, 2025));
    expect(x(2025)).toBeCloseTo(614);
    run(TURN_MS);
    expect(x(2025)).toBeCloseTo(614);
  });

  it("um ano que saiu da lista não mantém o laço acelerado", () => {
    const api = createRef<HoleApi>();
    const show = (n: number) => <YearHoles years={list(n)} active={2020} api={api} onSelect={() => {}} />;
    const view = render(show(4));
    run(100);
    act(() => api.current!.flash(2023));
    view.rerender(show(3));
    act(() => api.current!.flash(2023));
    run(100);
    gl.draw.mockClear();
    run(960);
    expect(gl.draw.mock.calls.length).toBeLessThanOrEqual(31);
  });

  it("lista nova no meio do arraste solta o cursor de arraste", () => {
    const show = (n: number) => (
      <YearHoles years={list(n)} active={2022} api={createRef()} onSelect={() => {}} />
    );
    const view = render(show(4));
    fireEvent.pointerDown(year(2022), { button: 0, clientX: 600, pointerId: 1 });
    fireEvent.pointerMove(year(2022), { clientX: 700, pointerId: 1 });
    expect(group().classList.contains("drag")).toBe(true);
    view.rerender(show(3));
    expect(group().classList.contains("drag")).toBe(false);
  });
});

describe("chegada no céu", () => {
  it("vale só a última de duas trocas, em now + TURN_MS", () => {
    const anim = createSkyAnim();
    const brush = {
      g: new Proxy({} as Record<string, unknown>, { get: () => () => {}, set: () => true }),
      k: 1,
      dpr: 1,
      height: 100,
      color: "0,0,0",
      sprites: new Map(),
    } as unknown as Brush;
    const onArrive = vi.fn();
    const paint = (t: number) =>
      drawSky(brush, anim, { t, side: 40, days: 0, barWidth: 3, still: false, hotDay: -1, hotStar: null, hovering: false, onArrive });
    const origin = { x: 600, y: 500 };
    transition(anim, [], [], { first: false, origin, now: 1000 });
    transition(anim, [], [], { first: false, origin, now: 1300 });
    paint(1000 + TURN_MS);
    paint(1300 + TURN_MS - 1);
    expect(onArrive).not.toHaveBeenCalled();
    paint(1300 + TURN_MS);
    paint(1300 + TURN_MS + 16);
    expect(onArrive).toHaveBeenCalledTimes(1);
  });
});
