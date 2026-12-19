// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { Cover } from "./Cover";
import { AchievementRow } from "./AchievementRow";
it("distingue conclusão e bloqueio", () => {
  const game = {
    id: 1,
    name: "Orbit",
    sources: [],
    installed: true,
    hidden: false,
    cover: null,
    minutes: 10,
    unlocked: 1,
    total: 1,
    complete: true,
    lastPlayed: null,
  };
  render(
    <MemoryRouter>
      <Cover game={game} />
      <Cover game={{ ...game, complete: false, unlocked: 0, cover: "a" }} />
      <AchievementRow
        ach={{
          id: 1,
          gameId: 1,
          gameName: "Orbit",
          apiName: "A",
          name: "A",
          description: "",
          icon: null,
          iconGray: null,
          globalPct: null,
          origin: null,
          unlockedAt: null,
        }}
      />
    </MemoryRouter>,
  );
  expect(screen.getAllByText("Órbita fechada")).toHaveLength(1);
  expect(screen.getByText("Sem capa, escolher imagem")).toBeTruthy();
  expect(screen.getByLabelText("Bloqueada")).toBeTruthy();
});
