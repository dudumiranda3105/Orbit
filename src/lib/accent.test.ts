import { describe, expect, it } from "vitest";
import { accentPalette, applyAccentVars } from "./accent";

describe("accentPalette", () => {
  it("usa #ab96f2 como --accent-text para o roxo padrão no tema escuro", () => {
    const p = accentPalette("#7b5cd6", "dark");
    expect(p.accent).toBe("#7b5cd6");
    expect(p.accentText).toBe("#ab96f2");
    expect(p.onAccent).toBe("#fff");
  });

  it("calcula --accent-text mais claro para qualquer cor de destaque no tema escuro", () => {
    const blue = accentPalette("#5b67ff", "dark");
    expect(blue.accentText).toMatch(/^#[0-9a-f]{6}$/i);
    expect(blue.accentText.toLowerCase()).not.toBe("#5b67ff");

    const green = accentPalette("#10b981", "dark");
    expect(green.onAccent).toBe("#111");
    expect(green.accentText).toMatch(/^#[0-9a-f]{6}$/i);
    expect(green.accentText.toLowerCase()).not.toBe("#10b981");

    const white = accentPalette("#f2f2f2", "dark");
    expect(white.onAccent).toBe("#111");
    expect(white.accentText).toBe("#ffffff");
  });

  it("ajusta --accent-text para leitura boa no tema claro", () => {
    const purple = accentPalette("#7b5cd6", "light");
    expect(purple.accentText).toMatch(/^#[0-9a-f]{6}$/i);
    const white = accentPalette("#f2f2f2", "light");
    expect(white.accentText).not.toBe("#ffffff");
    expect(white.accentText).not.toBe("#f2f2f2");
  });

  it("aplica todas as variáveis CSS no elemento raiz", () => {
    const props = new Map<string, string>();
    const fakeEl = {
      style: {
        setProperty: (k: string, v: string) => props.set(k, v),
      },
    } as unknown as HTMLElement;
    applyAccentVars(fakeEl, "#7b5cd6", "dark");
    expect(props.get("--accent")).toBe("#7b5cd6");
    expect(props.get("--accent-text")).toBe("#ab96f2");
    expect(props.get("--accent-hi")).toMatch(/^#[0-9a-f]{6}$/i);
    expect(props.get("--on-accent")).toBe("#fff");
  });
});
