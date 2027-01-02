// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OrbitSwitch } from "./OrbitSwitch";
import { Toggle } from "./Toggle";

afterEach(cleanup);
it("é um interruptor com nome e estado", () => {
  const onChange = vi.fn();
  const { rerender } = render(<OrbitSwitch label="Só instalados" checked={false} onChange={onChange} />);
  const sw = screen.getByRole("switch", { name: "Só instalados" });
  expect(sw.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(sw);
  expect(onChange).toHaveBeenCalledWith(true);
  rerender(<OrbitSwitch label="Só instalados" checked onChange={onChange} />);
  expect(sw.getAttribute("aria-checked")).toBe("true");
});

it("esconde o rótulo sem perder o nome e desenha a órbita fechada", () => {
  render(<OrbitSwitch label="Som" hideLabel checked={false} onChange={() => {}} />);
  const sw = screen.getByRole("switch", { name: "Som" });
  expect(sw.textContent).toBe("");
  expect(sw.querySelectorAll("path")).toHaveLength(2);
});

it("a casca Toggle usa o mesmo desenho", () => {
  render(<Toggle label="Aviso" checked onChange={() => {}} />);
  const sw = screen.getByRole("switch", { name: "Aviso" });
  expect(sw.classList.contains("orbit-switch")).toBe(true);
  expect(sw.textContent).toBe("Aviso");
});
