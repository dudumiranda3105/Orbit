// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { version } from "../../../package.json";
import { Sobre } from "./Sobre";

afterEach(cleanup);

it("mostra a versão, a etiqueta alpha e a licença", () => {
  render(<Sobre active="sobre" onOpenLog={() => {}} />);
  expect(screen.getByText("alpha").closest("p")?.textContent).toBe(
    `Versão ${version} alpha sob licença MIT`,
  );
});
