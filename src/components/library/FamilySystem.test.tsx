// @vitest-environment jsdom
import { StrictMode, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { orbitY, planetX } from "./familyOrbit";

const members = [
  { steamId: "1", name: "Ana", avatar: "ana.jpg" },
  { steamId: "2", name: "Bia", avatar: null },
];
const six = ["Ana", "Bia", "Caio", "Duda", "Enzo", "Fabi"].map((name, i) => ({
  steamId: String(i + 1),
  name,
  avatar: null,
}));

// A entrada vale uma vez por execução: cada teste começa de um módulo novo.
let FamilySystem: typeof import("./FamilySystem").FamilySystem;
beforeEach(async () => {
  vi.resetModules();
  ({ FamilySystem } = await import("./FamilySystem"));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (Element.prototype as { animate?: unknown }).animate;
});

function Controlled({ onChange }: { onChange?: (v: string | null) => void }) {
  const [value, setValue] = useState<string | null>(null);
  return (
    <>
      <FamilySystem
        members={members}
        count={3}
        value={value}
        onChange={(v) => {
          setValue(v);
          onChange?.(v);
        }}
      />
      <button onClick={() => setValue("2")}>de fora</button>
    </>
  );
}
const planet = (name: string) =>
  screen.getByText(name, { selector: ".fs-t" }).closest("button")!;
const hole = () => planet("Todo mundo");
const pressed = (el: Element) => el.getAttribute("aria-pressed");
// a bola acende pela classe da caixa, não do botão
const isLit = (el: Element) => (el.closest(".fs-hole") ?? el).classList.contains("lit");
const routes = () => document.querySelectorAll(".fs-route").length;

/** Liga o movimento, com os quadros na mão do teste. */
function frames() {
  const queue = new Map<number, FrameRequestCallback>();
  let id = 0;
  let now = 0;
  Element.prototype.animate = vi.fn() as never;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => (queue.set(++id, f), id));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((n) => void queue.delete(n));
  const step = (ms = 1000) => {
    const pending = [...queue.values()];
    queue.clear();
    now += ms;
    act(() => pending.forEach((f) => f(now)));
  };
  const run = (ms = 1000, each?: () => void) => {
    for (let i = 0; i < 400 && queue.size; i++) {
      step(ms);
      each?.();
    }
  };
  return { queue, step, run };
}

describe("FamilySystem", () => {
  it("a entrada acontece só na primeira vez, inclusive no StrictMode", () => {
    const { queue, run } = frames();
    const first = render(
      <StrictMode>
        <Controlled />
      </StrictMode>,
    );
    expect(planet("Ana").style.opacity).toBe("0");
    expect(queue.size).toBe(1);
    run();
    expect(planet("Ana").style.opacity).toBe("");
    first.unmount();
    render(<Controlled />);
    expect(queue.size).toBe(0);
    expect(planet("Ana").style.opacity).toBe("");
  });

  it("a entrada espera a família chegar", () => {
    const { queue } = frames();
    const view = render(<FamilySystem members={[]} count={3} value={null} onChange={() => {}} />);
    expect(queue.size).toBe(0);
    view.rerender(<FamilySystem members={members} count={3} value={null} onChange={() => {}} />);
    expect(planet("Ana").style.opacity).toBe("0");
    expect(queue.size).toBe(1);
  });

  it("as fotos ficam na curva da largura atual, na entrada e ao redimensionar", () => {
    let width = 973;
    let resized = () => {};
    vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => width);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const { run } = frames();
    render(<FamilySystem members={six} count={3} value={null} onChange={() => {}} />);

    const places = () =>
      six.map((m) => {
        const found = /translate\((.+)px,\s*(.+)px\)/.exec(planet(m.name).style.transform)!;
        return [Number(found[1]), Number(found[2])];
      });
    const onCurve = () =>
      places().forEach(([x, y]) => expect(y).toBeCloseTo(orbitY(x, width), 2));
    const atRest = () =>
      places().forEach(([x], i) => expect(x).toBeCloseTo(planetX(i, 6, width), 2));

    onCurve();
    run(100, onCurve);
    atRest();
    onCurve();
    width = 1600;
    act(() => resized());
    atRest();
    onCurve();
  });

  it("redimensionar no meio do percurso completa a constelação na largura nova", () => {
    let width = 973;
    let resized = () => {};
    vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => width);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const { queue, run } = frames();
    render(<Controlled />);
    run();
    fireEvent.click(planet("Bia"));
    width = 1200;
    act(() => resized());
    expect(queue.size).toBe(0);
    expect(routes()).toBe(1);
    expect(isLit(planet("Bia"))).toBe(true);
    const end = document.querySelector(".fs-line")!.getAttribute("d")!.split("L").pop()!;
    expect(Number(end.split(" ")[0])).toBeCloseTo(planetX(1, 2, 1200), 0);
  });

  it("seleciona um membro e volta para todos", () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    expect(pressed(hole())).toBe("true");
    expect(planet("Ana").title).toBe("Jogos de Ana");
    fireEvent.click(planet("Ana"));
    expect(onChange).toHaveBeenLastCalledWith("1");
    expect(pressed(planet("Ana"))).toBe("true");
    expect(planet("Ana").title).toBe("Remover filtro de Ana");
    expect(pressed(hole())).toBe("false");
    expect(isLit(planet("Ana"))).toBe(true);
    expect(routes()).toBe(1);
    fireEvent.click(planet("Ana"));
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(isLit(hole())).toBe(true);
    expect(routes()).toBe(0);
    fireEvent.click(planet("Bia"));
    fireEvent.click(hole());
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("responde a uma seleção vinda de fora", () => {
    render(<Controlled />);
    fireEvent.click(screen.getByRole("button", { name: "de fora" }));
    expect(pressed(planet("Bia"))).toBe("true");
    expect(isLit(planet("Bia"))).toBe(true);
    expect(isLit(hole())).toBe(false);
    expect(document.querySelector(".fs-line")?.getAttribute("d")).toMatch(/^M/);
  });

  it("clique no meio do percurso cancela o anterior e chega ao último destino", () => {
    const { queue, step, run } = frames();
    render(<Controlled />);
    run();
    fireEvent.click(planet("Ana"));
    step(10);
    step(200);
    const first = [...queue.keys()];
    expect(first).toHaveLength(1);
    expect(isLit(planet("Ana"))).toBe(false);
    fireEvent.click(planet("Bia"));
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(first[0]);
    expect(queue.has(first[0])).toBe(false);
    // outro clique enquanto a linha ainda recolhe
    step(10);
    step(50);
    fireEvent.click(planet("Ana"));
    fireEvent.click(planet("Bia"));
    expect(queue.size).toBe(1);
    run();
    expect(isLit(planet("Bia"))).toBe(true);
    expect(isLit(planet("Ana"))).toBe(false);
    expect(routes()).toBe(1);
    fireEvent.click(hole());
    run();
    expect(routes()).toBe(0);
    expect(isLit(hole())).toBe(true);
  });

  it("desmontar no meio do percurso não deixa quadros nem temporizadores", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { queue, run } = frames();
    const view = render(<Controlled />);
    run();
    fireEvent.click(planet("Ana"));
    expect(queue.size).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    view.unmount();
    expect(queue.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("desmontar durante a entrada não deixa quadros", () => {
    const { queue } = frames();
    const view = render(<Controlled />);
    expect(queue.size).toBe(1);
    view.unmount();
    expect(queue.size).toBe(0);
  });

  it("Todo mundo fica entre as duas metades na ordem de tabulação", () => {
    const three = [...members, { steamId: "3", name: "Caio", avatar: null }];
    render(<FamilySystem members={three} count={3} value={null} onChange={() => {}} />);
    const names = screen.getAllByRole("button").map((b) => b.querySelector(".fs-t")!.textContent);
    expect(names).toEqual(["Ana", "Bia", "Todo mundo", "Caio"]);
  });

  it("foto que falha vira inicial", () => {
    render(<Controlled />);
    fireEvent.error(document.querySelector("img")!);
    expect(document.querySelector("img")).toBeNull();
    expect(planet("Ana").textContent).toBe("AAna");
  });

  it("o buraco negro não é recriado quando a família chega", () => {
    const view = render(<FamilySystem members={[]} count={3} value={null} onChange={() => {}} />);
    const ball = document.querySelector(".bh");
    expect(ball).not.toBeNull();
    view.rerender(<FamilySystem members={members} count={3} value={null} onChange={() => {}} />);
    expect(ball!.isConnected).toBe(true);
    expect(document.querySelector(".bh")).toBe(ball);
    expect(pressed(screen.getByRole("button", { name: "Todo mundo" }))).toBe("true");
  });

  it("cada foto tem o seu anel em SVG", () => {
    render(<Controlled />);
    expect(document.querySelectorAll(".fs-b > svg.fs-ring circle")).toHaveLength(2);
  });

  it("sem família mostra só o horizonte decorativo", () => {
    const { container } = render(
      <FamilySystem members={[]} count={3} value={null} onChange={() => {}} />,
    );
    const orb = container.querySelector(".fs-orb")!;
    expect(orb.getAttribute("aria-hidden")).toBe("true");
    expect(orb.getAttribute("role")).toBeNull();
    expect(orb.querySelector("button")).toBeNull();
    expect(orb.textContent).toBe("");
    expect(orb.querySelector(".fs-limb")).not.toBeNull();
    expect(orb.querySelector("canvas")).not.toBeNull();
  });
});
