// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, it, expect } from "vitest";
import { Toast } from "./toast";
afterEach(cleanup);
it("exibe raridade e origem", () => {
  const ach = {
    id: 1,
    gameId: 1,
    apiName: "X",
    gameName: "Orbit",
    name: "Primeiro passo",
    description: "",
    icon: null,
    iconGray: null,
    unlockedAt: 1,
    origin: "steam" as const,
    globalPct: 4.1,
  };
  const view = render(<Toast ach={ach} />);
  for (const text of [
    "Conquista desbloqueada",
    ach.name,
    "Rara, 4,1% dos jogadores",
  ])
    expect(screen.getByText(text)).toBeTruthy();
  view.rerender(<Toast ach={{ ...ach, origin: "emu", globalPct: null }} />);
  expect(screen.getByText("Emulador, sem estatística global")).toBeTruthy();
});
it("cartão agrupado não repete o rótulo de conquista", () => {
  const ach = {
    id: -1,
    gameId: 0,
    apiName: "",
    gameName: "Orbit",
    name: "7 conquistas desbloqueadas",
    description: "",
    icon: null,
    iconGray: null,
    unlockedAt: 1,
    origin: null,
    globalPct: null,
  };
  render(<Toast ach={ach} />);
  expect(screen.getByText("7 conquistas desbloqueadas")).toBeTruthy();
  expect(screen.queryByText("Conquista desbloqueada")).toBeNull();
});
