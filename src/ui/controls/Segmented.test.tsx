// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { Segmented } from "./Segmented";

afterEach(cleanup);

const options = [
  { value: "a", label: "Um" },
  { value: "b", label: "Dois" },
  { value: "c", label: "Três" },
];

function Case() {
  const [value, setValue] = useState("a");
  return <Segmented label="Posição" options={options} value={value} onChange={setValue} />;
}

const radio = (name: string) => screen.getByRole("radio", { name });
const checked = (name: string) => radio(name).getAttribute("aria-checked") === "true";

it("é um grupo de escolha única com um só item no Tab", () => {
  render(<Case />);
  expect(screen.getByRole("radiogroup", { name: "Posição" })).toBeTruthy();
  expect(checked("Um")).toBe(true);
  expect(screen.getAllByRole("radio").map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  fireEvent.click(radio("Dois"));
  expect(checked("Dois")).toBe(true);
  expect(screen.getAllByRole("radio").map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
});

it("setas dão a volta e Home e End vão às pontas, levando o foco", () => {
  render(<Case />);
  const press = (from: string, key: string) => fireEvent.keyDown(radio(from), { key });
  press("Um", "ArrowLeft");
  expect(checked("Três")).toBe(true);
  expect(document.activeElement).toBe(radio("Três"));
  press("Três", "ArrowRight");
  expect(checked("Um")).toBe(true);
  press("Um", "ArrowDown");
  expect(checked("Dois")).toBe(true);
  press("Dois", "ArrowUp");
  expect(checked("Um")).toBe(true);
  press("Um", "End");
  expect(checked("Três")).toBe(true);
  press("Três", "Home");
  expect(checked("Um")).toBe(true);
});
