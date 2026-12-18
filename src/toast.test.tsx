// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { it, expect } from "vitest";
import { Toast } from "./toast";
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
