// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlideMarker, glideFrames } from "./GlideMarker";

describe("glideFrames", () => {
  const a = { left: 10, top: 0, width: 50, height: 30 };
  const b = { left: 100, top: 0, width: 60, height: 30 };
  it("estica do início ao fim quando as opções estão na mesma linha", () => {
    const frames = glideFrames(a, b);
    expect(frames).toHaveLength(3);
    expect(frames[1]).toMatchObject({ left: "10px", width: "150px", offset: 0.38 });
    expect(frames[2]).toMatchObject({ left: "100px", width: "60px" });
  });
  it("só desliza quando muda de linha", () => {
    expect(glideFrames(a, { ...b, top: 40 })).toHaveLength(2);
  });
});

function Options({ active }: { active: string }) {
  return (
    <div>
      <GlideMarker active={active} line />
      {["a", "b"].map((v) => (
        <button key={v} aria-pressed={v === active}>{v}</button>
      ))}
    </div>
  );
}
describe("GlideMarker", () => {
  const animate = vi.fn(() => ({ cancel() {} }));
  beforeEach(() => {
    Element.prototype.animate = animate as never;
    Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
      configurable: true,
      get() { return this.textContent === "b" ? 100 : 10; },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 50 });
  });
  afterEach(() => {
    cleanup();
    animate.mockClear();
    delete (Element.prototype as { animate?: unknown }).animate;
    delete (HTMLElement.prototype as { offsetLeft?: unknown }).offsetLeft;
    delete (HTMLElement.prototype as { offsetWidth?: unknown }).offsetWidth;
  });
  it("fica sobre a opção ativa e desliza quando ela muda", () => {
    const { container, rerender } = render(<Options active="a" />);
    const marker = container.querySelector<HTMLElement>(".glide")!;
    expect(marker.style.left).toBe("2px");
    expect(marker.style.width).toBe("66px");
    expect(animate).not.toHaveBeenCalled();
    rerender(<Options active="b" />);
    expect(marker.style.left).toBe("92px");
    expect(animate).toHaveBeenCalledTimes(1);
  });
});
