// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LibraryCount } from "./LibraryCount";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (Element.prototype as { animate?: unknown }).animate;
});
it("sem animação mostra o número direto, no singular e no plural", () => {
  const { rerender, container } = render(<LibraryCount value={50} />);
  expect(screen.getByText("50 jogos")).toBeTruthy();
  rerender(<LibraryCount value={1} />);
  expect(screen.getByText("1 jogo")).toBeTruthy();
  expect(container.querySelector("[aria-live], [role]")).toBeNull();
});
it("com animação conta até o número novo", () => {
  const frames: FrameRequestCallback[] = [];
  Element.prototype.animate = vi.fn() as never;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => frames.push(f));
  render(<LibraryCount value={100} />);
  expect(screen.getByText("0 jogos")).toBeTruthy();
  frames.shift()!(1000);
  frames.shift()!(1420);
  expect(screen.getByText("100 jogos")).toBeTruthy();
});
