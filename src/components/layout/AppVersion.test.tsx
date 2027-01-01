// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, expect, it } from "vitest";
import { version } from "../../../package.json";
import { AppVersion } from "./AppVersion";

afterEach(cleanup);

it("mostra a versão do package.json seguida da etiqueta alpha", () => {
  const { container } = render(<AppVersion />);
  expect(container.textContent).toBe(`Versão ${version} alpha`);
  expect(screen.getByText("alpha").className).toBe("app-version-tag");
});

it("package.json e Cargo.toml têm a mesma versão", () => {
  const cargo = readFileSync(resolve(__dirname, "../../../src-tauri/Cargo.toml"), "utf8");
  // A primeira linha "version =" do arquivo é a do [package].
  expect(cargo.match(/^version = "([^"]+)"/m)?.[1]).toBe(version);
});
