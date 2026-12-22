import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

  it("tema escuro com os valores do protótipo", () => {
    const b = block("[data-theme=dark]");
    for (const v of ["--bg:#000", "--ink:#f2f2f2", "--mute:#8d8d93", "--surface:#121214", "--surface2:#1b1b1e", "--line:#232326", "--logo:none"]) {
      expect(b).toContain(v);
    }
  });

  it("tema claro com os valores do protótipo", () => {
    const b = block("[data-theme=light]");
    for (const v of ["--bg:#e8e8eb", "--ink:#141418", "--mute:#686872", "--surface:#f6f6f8", "--surface2:#ececef", "--line:#d6d6db", "--logo:invert(1)"]) {
      expect(b).toContain(v);
    }
  });
});

it("permite encolher a coluna de conquistas em janelas estreitas", () => {
  const orbit = readFileSync(resolve(__dirname, "orbit.css"), "utf8").replace(/\s+/g, "");
  expect(orbit).toContain(".ar{grid-template-columns:48pxminmax(0,1fr)");
});
