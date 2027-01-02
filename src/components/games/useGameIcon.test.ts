// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGameIcon } from "./useGameIcon";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => "asset://" + p }));

interface Fake {
  width: number;
  fails?: boolean;
  /** Alfa de cada canto; `undefined` = leitura bloqueada. */
  alpha?: number[];
}
let files: Record<string, Fake> = {};
let drawn: Fake;

class FakeImage {
  crossOrigin: string | null = null;
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  fake?: Fake;
  set src(url: string) {
    const fake = files[url];
    if (!fake) return;
    // Sem `crossOrigin` o canvas não poderia ler o ícone de outro servidor.
    expect(this.crossOrigin).toBe("anonymous");
    this.fake = fake;
    queueMicrotask(() => {
      if (fake.fails) return this.onerror?.();
      this.naturalWidth = this.naturalHeight = fake.width;
      this.onload?.();
    });
  }
}

beforeEach(() => {
  vi.stubGlobal("Image", FakeImage);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: (img: FakeImage) => (drawn = img.fake!),
    getImageData: () => {
      if (!drawn.alpha) throw new Error("tainted");
      return { data: new Uint8ClampedArray(drawn.alpha.flatMap((a) => [0, 0, 0, a])) };
    },
  } as unknown as CanvasRenderingContext2D);
});
afterEach(() => {
  cleanup();
  files = {};
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function load(url: string, fake: Fake) {
  files[url] = fake;
  const hook = renderHook(() => useGameIcon(url));
  await act(async () => {});
  return hook.result.current;
}

describe("useGameIcon", () => {
  it("sem ícone usa a capa na hora", () => {
    expect(renderHook(() => useGameIcon(null)).result.current).toEqual({ kind: "cap" });
    expect(renderHook(() => useGameIcon(undefined)).result.current).toEqual({ kind: "cap" });
  });

  it("ícone pequeno vira capa", async () => {
    const got = await load("https://x/pequeno.png", { width: 127, alpha: [255, 255, 255, 255] });
    expect(got).toEqual({ kind: "cap" });
  });

  it("erro ao carregar vira capa", async () => {
    expect(await load("https://x/erro.png", { width: 256, fails: true })).toEqual({ kind: "cap" });
  });

  it("cantos opacos preenchem o centro", async () => {
    const got = await load("https://x/cheio.png", { width: 128, alpha: [255, 255, 255, 255] });
    expect(got).toEqual({ kind: "full", src: "https://x/cheio.png" });
  });

  it("algum canto transparente é um ícone com forma própria", async () => {
    const got = await load("https://x/forma.png", { width: 256, alpha: [255, 0, 255, 255] });
    expect(got).toEqual({ kind: "own", src: "https://x/forma.png" });
  });

  it("leitura bloqueada conta como forma própria", async () => {
    const got = await load("https://x/bloqueado.png", { width: 256 });
    expect(got).toEqual({ kind: "own", src: "https://x/bloqueado.png" });
  });

  it("converte o caminho local e lembra o resultado", async () => {
    files["asset://C:\\icone.png"] = { width: 256, alpha: [255, 255, 255, 255] };
    const first = renderHook(() => useGameIcon("C:\\icone.png"));
    await act(async () => {});
    expect(first.result.current).toEqual({ kind: "full", src: "asset://C:\\icone.png" });
    files = {};
    // Já conhecido: sem carregar de novo.
    expect(renderHook(() => useGameIcon("C:\\icone.png")).result.current).toEqual(
      first.result.current,
    );
  });

  it("só mostra a capa se o ícone demorar", () => {
    vi.useFakeTimers();
    const hook = renderHook(() => useGameIcon("https://x/lento.png"));
    expect(hook.result.current).toBeNull();
    act(() => void vi.advanceTimersByTime(249));
    expect(hook.result.current).toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(hook.result.current).toEqual({ kind: "cap" });
  });
});
