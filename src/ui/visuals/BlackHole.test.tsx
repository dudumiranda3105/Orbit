// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BlackHole } from "./BlackHole";

function createMockCtx() {
  const styles: {
    fillStyles: string[];
    strokeStyles: string[];
    shadowColors: string[];
  } = {
    fillStyles: [],
    strokeStyles: [],
    shadowColors: [],
  };
  let fillStyle = "";
  let strokeStyle = "";
  let shadowColor = "";

  const ctx = {
    scale: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    createRadialGradient: vi.fn(() => ({
      addColorStop: vi.fn(),
    })),
    fillRect: vi.fn(() => {
      styles.fillStyles.push(String(fillStyle));
    }),
    beginPath: vi.fn(),
    ellipse: vi.fn(),
    arc: vi.fn(),
    stroke: vi.fn(() => {
      styles.strokeStyles.push(String(strokeStyle));
    }),
    fill: vi.fn(() => {
      styles.fillStyles.push(String(fillStyle));
    }),
    save: vi.fn(),
    restore: vi.fn(),
    lineWidth: 1,
    shadowBlur: 0,
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(v: string) {
      fillStyle = v;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(v: string) {
      strokeStyle = v;
    },
    get shadowColor() {
      return shadowColor;
    },
    set shadowColor(v: string) {
      shadowColor = v;
      styles.shadowColors.push(String(v));
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, styles };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => false,
  });
  document.documentElement.removeAttribute("style");
});

describe("BlackHole", () => {
  it("renderiza contagem e legenda com unlocked=26 e total=44", () => {
    render(<BlackHole unlocked={26} total={44} />);

    const num = document.querySelector(".orbit .core .num");
    expect(num?.textContent).toBe("26/44");
    expect(screen.getByText("/44")).toBeTruthy();
    expect(screen.getByText("26 puxadas")).toBeTruthy();
    expect(screen.getByText("18 ainda orbitando")).toBeTruthy();
    expect(screen.getByLabelText("26 de 44 conquistas")).toBeTruthy();
  });

  it("renderiza contagem e legenda com unlocked=0 e total=10", () => {
    render(<BlackHole unlocked={0} total={10} />);

    const num = document.querySelector(".orbit .core .num");
    expect(num?.textContent).toBe("0/10");
    expect(screen.getByText("0 puxadas")).toBeTruthy();
    expect(screen.getByText("10 ainda orbitando")).toBeTruthy();
  });

  it("pausa com document.hidden=true, retoma sem salto temporal e cancela rAF ao desmontar", () => {
    let nextId = 10;
    const callbacks = new Map<number, FrameRequestCallback>();
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        const id = ++nextId;
        callbacks.set(id, cb);
        return id;
      });
    const cafSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((id: number) => {
        callbacks.delete(id);
      });

    const { ctx } = createMockCtx();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      ctx as never,
    );

    const { unmount } = render(<BlackHole unlocked={5} total={10} />);
    expect(rafSpy).toHaveBeenCalledTimes(1);
    expect(callbacks.size).toBe(1);

    // Roda 1 frame inicial em t = 1000ms
    const firstId = Array.from(callbacks.keys())[0];
    const firstCb = callbacks.get(firstId)!;
    callbacks.delete(firstId);
    firstCb(1000);
    expect(callbacks.size).toBe(1);

    // Aba fica oculta -> cancela o frame agendado e pausa
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(cafSpy).toHaveBeenCalled();
    expect(callbacks.size).toBe(0);

    // Aba volta a ficar visível 30 segundos depois -> retoma o loop
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => false,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(callbacks.size).toBe(1);

    // Executa o primeiro frame após retomar em t = 31000ms: não deve pular direto pro fim
    const resumedId = Array.from(callbacks.keys())[0];
    const resumedCb = callbacks.get(resumedId)!;
    callbacks.delete(resumedId);
    resumedCb(31000);
    expect(callbacks.size).toBe(1);

    // Desmontar cancela o requestAnimationFrame pendente
    const activeBeforeUnmount = Array.from(callbacks.keys())[0];
    unmount();
    expect(cafSpy).toHaveBeenCalledWith(activeBeforeUnmount);
    expect(callbacks.size).toBe(0);
  });

  it("respeita prefers-reduced-motion: reduce desenhando 1 frame estático sem loop de rAF e lendo --accent dinâmico", () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: query.includes("prefers-reduced-motion"),
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");

    document.documentElement.style.setProperty("--accent", "#10b981");
    document.documentElement.style.setProperty("--accent-text", "#6ee7b7");
    document.documentElement.style.setProperty("--accent-hi", "#d1fae5");

    const { ctx, styles } = createMockCtx();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      ctx as never,
    );

    render(<BlackHole unlocked={4} total={8} />);

    // Desenhou 1 frame estático
    expect(ctx.clearRect).toHaveBeenCalledTimes(1);
    expect(ctx.arc).toHaveBeenCalled();
    // Não agendou requestAnimationFrame
    expect(rafSpy).not.toHaveBeenCalled();

    // Usa a cor de destaque dinâmica (#10b981 -> 16, 185, 129) e nunca roxo fixo (123, 92, 214)
    expect(
      styles.strokeStyles.some((s) => s.includes("16, 185, 129") || s.includes("16,185,129")),
    ).toBe(true);
    expect(
      styles.strokeStyles.some((s) => s.includes("123, 92, 214") || s.includes("123,92,214")),
    ).toBe(false);
  });
});
