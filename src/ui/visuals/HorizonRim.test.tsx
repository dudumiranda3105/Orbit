// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HorizonRim } from "./HorizonRim";

afterEach(cleanup);

describe("HorizonRim", () => {
  it("renderiza forma redonda com imagem e contorno Horizonte", () => {
    const { container } = render(
      <HorizonRim shape="circle">
        <img src="avatar.jpg" alt="Foto do perfil" />
      </HorizonRim>,
    );
    const rim = container.querySelector(".horizon-rim");
    expect(rim?.classList.contains("circle")).toBe(true);
    expect(screen.getByAltText("Foto do perfil")).toBeTruthy();
  });

  it("renderiza forma arredondada com atraso opcional e sem conteúdo vazio quebrar", () => {
    const { container } = render(
      <HorizonRim shape="rounded" delay={-4} radius={16}>
        <span>Vazio</span>
      </HorizonRim>,
    );
    const rim = container.querySelector(".horizon-rim") as HTMLElement;
    expect(rim.classList.contains("rounded")).toBe(true);
    expect(rim.style.animationDelay).toBe("-4s");
    expect(rim.style.getPropertyValue("--rim-r")).toBe("16px");
    expect(screen.getByText("Vazio")).toBeTruthy();
  });

  it("usa variáveis CSS da cor de destaque e respeita prefers-reduced-motion no CSS", () => {
    const css = readFileSync(resolve(__dirname, "./HorizonRim.css"), "utf8");
    expect(css).toContain("@property --ang");
    expect(css).toContain(".horizon-rim");
    expect(css).toContain("var(--accent)");
    expect(css).toContain("prefers-reduced-motion: no-preference");
  });
});
