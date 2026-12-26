// @vitest-environment jsdom
import { StrictMode } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGridFlip } from "./useGridFlip";

interface Fake {
  el: Element;
  frames: Keyframe[];
  cancel: () => void;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
}
let anims: Fake[] = [];

function Grid({ ids, layout = "a", batch = 60 }: { ids: number[]; layout?: string; batch?: number }) {
  const { gridRef, ghostRef } = useGridFlip(ids, layout, batch);
  return (
    <>
      <div ref={ghostRef} data-testid="ghosts" />
      <div ref={gridRef} data-step={layout === "a" ? 100 : 80}>
        {ids.map((id) => (
          <div key={id} data-flip-key={id} id={"slot" + id}>
            <span>jogo {id}</span>
          </div>
        ))}
      </div>
    </>
  );
}
const ghosts = () => document.querySelector('[data-testid="ghosts"]')!.children;

beforeEach(() => {
  anims = [];
  Element.prototype.animate = vi.fn(function (this: Element, frames: Keyframe[]) {
    const anim: Fake = { el: this, frames, onfinish: null, oncancel: null, cancel: vi.fn() };
    anims.push(anim);
    return anim;
  }) as never;
  const index = (el: HTMLElement) => Array.from(el.parentElement!.children).indexOf(el);
  Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
    configurable: true,
    get() { return index(this) * Number(this.parentElement!.dataset.step); },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 90 });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 90 });
});
afterEach(() => {
  cleanup();
  for (const key of ["offsetLeft", "offsetWidth", "offsetHeight"])
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
  delete (Element.prototype as { animate?: unknown }).animate;
});

describe("useGridFlip", () => {
  it("anima a primeira aparição, inclusive no StrictMode", () => {
    render(<StrictMode><Grid ids={[1, 2]} /></StrictMode>);
    expect(anims.filter((a) => !vi.mocked(a.cancel).mock.calls.length)).toHaveLength(2);
  });
  it("Mostrar mais (só o lote cresce) não anima", () => {
    const { rerender } = render(<Grid ids={[1, 2]} />);
    anims = [];
    rerender(<Grid ids={[1, 2, 3, 4]} batch={120} />);
    expect(anims).toHaveLength(0);
  });
  it("filtro que só acrescenta no fim anima a entrada", () => {
    const { rerender } = render(<Grid ids={[1, 2]} />);
    anims = [];
    rerender(<Grid ids={[1, 2, 3]} />);
    expect(anims.map((a) => a.el.id)).toEqual(["slot3"]);
  });
  it("o lote volta a 60 sem mudar a lista e o próximo Mostrar mais continua sem animar", () => {
    const { rerender } = render(<Grid ids={[1, 2]} batch={120} />);
    rerender(<Grid ids={[1, 2]} batch={60} />);
    anims = [];
    rerender(<Grid ids={[1, 2, 3]} batch={120} />);
    expect(anims).toHaveLength(0);
  });
  it("mudança de layoutKey desliza os cards", () => {
    const { rerender } = render(<Grid ids={[1, 2]} />);
    anims = [];
    rerender(<Grid ids={[1, 2]} layout="b" />);
    expect(anims.map((a) => [a.el.id, a.frames[0].transform])).toEqual([
      ["slot2", "translate(20px, 0px) scale(1)"],
    ]);
  });
  it("sem animação disponível nem mede", () => {
    delete (Element.prototype as { animate?: unknown }).animate;
    const read = vi.fn(() => 0);
    Object.defineProperty(HTMLElement.prototype, "offsetLeft", { configurable: true, get: read });
    const { rerender } = render(<Grid ids={[1, 2]} />);
    rerender(<Grid ids={[2]} />);
    expect(read).not.toHaveBeenCalled();
  });
  it("quem fica desliza, quem entra sobe e quem sai deixa uma cópia que é limpa", () => {
    const { rerender } = render(<Grid ids={[1, 2]} />);
    anims = [];
    rerender(<Grid ids={[2, 3]} />);
    expect(ghosts()).toHaveLength(1);
    const ghost = ghosts()[0] as HTMLElement;
    expect(ghost.getAttribute("aria-hidden")).toBe("true");
    expect(ghost.hasAttribute("inert")).toBe(true);
    expect(ghost.querySelector("[id]")).toBeNull();
    expect(ghost.id).toBe("");
    expect(ghost.hasAttribute("data-flip-key")).toBe(false);
    const stay = anims.find((a) => a.el.id === "slot2")!;
    expect(stay.frames[0].transform).toBe("translate(100px, 0px) scale(1)");
    expect(anims.find((a) => a.el.id === "slot3")!.frames[0].opacity).toBe(0);
    anims.find((a) => a.el === ghost)!.onfinish!();
    expect(ghosts()).toHaveLength(0);
  });
  it("render sem mudança não anima", () => {
    const { rerender } = render(<Grid ids={[1, 2]} />);
    anims = [];
    rerender(<Grid ids={[1, 2]} />);
    expect(anims).toHaveLength(0);
  });
  it("desmontar no meio não deixa cópias nem animações", () => {
    const { rerender, unmount } = render(<Grid ids={[1, 2]} />);
    rerender(<Grid ids={[]} />);
    const layer = document.querySelector('[data-testid="ghosts"]')!;
    expect(layer.children).toHaveLength(2);
    unmount();
    expect(layer.children).toHaveLength(0);
    expect(anims.slice(-2).every((a) => vi.mocked(a.cancel).mock.calls.length > 0)).toBe(true);
  });
});
