import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "tokens.css"), "utf8").replace(/\s+/g, "");

function block(selector: string): string {
  const start = css.indexOf(selector + "{");
  expect(start, `bloco ${selector} existe`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

describe("tokens.css", () => {
  it("define a cor de destaque padrão e as fontes", () => {
    expect(css).toContain("--accent:#7b5cd6");
    expect(css).toContain("--accent-text:#ab96f2");
    expect(css).toContain("--on-accent:#fff");
    expect(css).toContain('--head:"SpaceGrotesk"');
    expect(css).toContain('--body:"Onest"');
  });

  it("empacota as fontes pelo @fontsource", () => {
    expect(css).toContain("@fontsource/space-grotesk");
    expect(css).toContain("@fontsource/onest");
  });

  it("tokens do tema escuro em :root, com os valores do protótipo", () => {
    const b = block(":root");
    for (const v of ["color-scheme:dark", "--bg:#000", "--ink:#f2f2f2", "--mute:#8d8d93", "--dim:#5d5c64", "--surface:#121214", "--surface2:#1b1b1e", "--line:#232326"]) {
      expect(b).toContain(v);
    }
  });
});

it("permite encolher a coluna de conquistas em janelas estreitas", () => {
  const orbit = readFileSync(resolve(__dirname, "../global/orbit.css"), "utf8").replace(/\s+/g, "");
  expect(orbit).toContain(".ar{grid-template-columns:48pxminmax(0,1fr)");
});

it("só existe o tema escuro: nada troca de tema pelo atributo ou pelo sistema", () => {
  const root = resolve(__dirname, "../../..");
  // Montados em partes para este arquivo não se acusar.
  const forbidden = new RegExp(["data" + "-theme", "dataset\\.theme", "prefers" + "-color-scheme"].join("|"));
  const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(css|tsx?)$/.test(f))
    .map((f) => join("src", f))
    .concat("index.html", "toast.html");
  expect(files.filter((f) => forbidden.test(readFileSync(join(root, f), "utf8")))).toEqual([]);
});

it("o contador da Biblioteca não estiliza os outros spans do título, como o céu dos botões", () => {
  for (const file of ["orbit.css", "compact.css"]) {
    expect(readFileSync(resolve(__dirname, "../global", file), "utf8")).not.toMatch(/#biblioteca \.title span\b/);
  }
});
