// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { GameCard } from "../lib/api";
import { Cover } from "./Cover";

afterEach(cleanup);

function makeGame(overrides: Partial<GameCard> = {}): GameCard {
  return {
    id: 1,
    name: "Satisfactory",
    sources: ["steam"],
    installed: true,
    hidden: false,
    cover: "https://example.com/cover.jpg",
    minutes: 13800,
    unlocked: 26,
    total: 44,
    complete: false,
    lastPlayed: null,
    ...overrides,
  };
}

function renderCover(overrides: Partial<GameCard> = {}) {
  return render(
    <MemoryRouter>
      <Cover game={makeGame(overrides)} />
    </MemoryRouter>,
  );
}

describe("Cover", () => {
  it("mostra anel vazio, 0/20 e horas em 0%", () => {
    const { container } = renderCover({ unlocked: 0, total: 20, minutes: 120 });
    expect(screen.getByText("0/20")).toBeTruthy();
    expect(screen.getByText("2 h")).toBeTruthy();
    const ring = container.querySelector(".meta svg");
    expect(ring).toBeTruthy();
    const progress = ring?.querySelectorAll("ellipse")[1];
    expect(progress?.getAttribute("stroke-opacity")).toBe("0");
    expect(progress?.getAttribute("stroke-dasharray")).toBe("0 100");
  });

  it("mostra anel parcial, contagem e horas quando em progresso", () => {
    const { container } = renderCover({ unlocked: 26, total: 44, minutes: 13800 });
    expect(screen.getByText("26/44")).toBeTruthy();
    expect(screen.getByText("230 h")).toBeTruthy();
    const ring = container.querySelector(".meta svg");
    expect(ring).toBeTruthy();
    const progress = ring?.querySelectorAll("ellipse")[1];
    expect(progress?.getAttribute("stroke")).toContain("--ink");
    expect(progress?.getAttribute("stroke-dasharray")).toBe(
      `${(26 / 44) * 100} 100`,
    );
  });

  it("mostra Órbita fechada em 100% sem o selo antigo", () => {
    const { container } = renderCover({
      unlocked: 44,
      total: 44,
      complete: true,
      minutes: 13800,
    });
    const label = screen.getByText("Órbita fechada");
    expect(label.classList.contains("full")).toBe(true);
    expect(screen.getByText("230 h")).toBeTruthy();
    expect(screen.queryByText("100%")).toBeNull();
    const progress = container.querySelectorAll(".meta svg ellipse")[1];
    expect(progress?.getAttribute("stroke")).toBe("var(--accent-text)");
    expect(progress?.getAttribute("stroke-dasharray")).toBe("100 100");
    expect(container.querySelector(".cover-rim")).toBeTruthy();
  });

  it("mostra apenas as horas quando o jogo não tem conquistas", () => {
    const { container } = renderCover({
      unlocked: 0,
      total: 0,
      complete: false,
      minutes: 600,
    });
    expect(screen.getByText("10 h")).toBeTruthy();
    expect(container.querySelector(".meta svg")).toBeNull();
    expect(screen.queryByText("0/0")).toBeNull();
    expect(screen.queryByText("Órbita fechada")).toBeNull();
  });

  it("mantém o botão de escolher imagem quando está sem capa", () => {
    renderCover({ cover: null, steamAppid: undefined });
    expect(screen.getByText("Sem capa, escolher imagem")).toBeTruthy();
  });
});
