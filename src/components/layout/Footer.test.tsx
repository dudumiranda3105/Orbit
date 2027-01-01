// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { version } from "../../../package.json";
import { Footer } from "./Footer";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = () =>
  render(
    <MemoryRouter>
      <div className="app-window">
        <Footer />
      </div>
    </MemoryRouter>,
  );

it("mostra versão, autor, ano e a logo como link para a Home", () => {
  mount();
  expect(screen.getByText(`Versão ${version}`)).toBeTruthy();
  expect(screen.getByText("alpha")).toBeTruthy();
  expect(screen.getByText("iSoft").parentElement?.textContent).toBe("Feito por iSoft");
  expect(screen.getByText(`© ${new Date().getFullYear()} Orbit`)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Orbit, ir para a Home" }).getAttribute("href")).toBe("/");
});

it.each([
  [false, "smooth"],
  [true, "auto"],
])("volta ao topo (movimento reduzido: %s)", (reduce, behavior) => {
  vi.stubGlobal("matchMedia", () => ({ matches: reduce }));
  const { container } = mount();
  const scrollTo = vi.fn();
  container.querySelector(".app-window")!.scrollTo = scrollTo;
  fireEvent.click(screen.getByRole("button", { name: "Voltar ao topo" }));
  expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior });
});
