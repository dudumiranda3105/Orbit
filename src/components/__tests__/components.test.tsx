// @vitest-environment jsdom
import { render, screen, fireEvent, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { Cover } from "../games/Cover";
import { AchievementRow } from "../achievements/AchievementRow";
import { SourceIcon } from "../shared/SourceIcon";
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
  const { container } = render(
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
  expect(container.querySelectorAll(".horizon-card")).toHaveLength(2);
  expect(screen.getAllByText("Órbita fechada")).toHaveLength(1);
  expect(screen.getByText("Sem capa, escolher imagem")).toBeTruthy();
  expect(screen.getByLabelText("Bloqueada")).toBeTruthy();
});
it("distingue o ícone de jogo manual do de pasta", () => {
  render(
    <>
      <SourceIcon kind="manual" />
      <SourceIcon kind="folder" />
    </>,
  );
  expect(screen.getByLabelText("Manual").innerHTML).not.toBe(
    screen.getByLabelText("Pasta").innerHTML,
  );
});
it("linha de conquista secreta só mostra a descrição depois de revelar", () => {
  render(
    <MemoryRouter>
      <AchievementRow
        ach={{
          id: 9,
          gameId: 1,
          gameName: "Orbit",
          apiName: "S",
          name: "S",
          description: "O fim",
          icon: null,
          iconGray: null,
          globalPct: null,
          origin: null,
          unlockedAt: null,
          hidden: true,
        }}
      />
    </MemoryRouter>,
  );
  expect(screen.queryByText("O fim")).toBeNull();
  expect(screen.getByText("Conquista secreta")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Revelar" }));
  expect(screen.getByText("O fim")).toBeTruthy();
});
it("o ícone da origem diz onde a conquista foi pega", () => {
  render(
    <MemoryRouter>
      <AchievementRow
        ach={{
          id: 10,
          gameId: 1,
          gameName: "Orbit",
          apiName: "O",
          name: "O",
          description: "",
          icon: null,
          iconGray: null,
          globalPct: null,
          origin: "emu",
          unlockedAt: 1,
        }}
      />
    </MemoryRouter>,
  );
  expect(screen.getByRole("img", { name: "Conquista pega no Orbit" }).title).toBe(
    "Conquista pega no Orbit",
  );
});

it("dá o controle só ao jogo retrô e trata o save de PC como Sem loja", () => {
  const { container } = render(
    <>
      <SourceIcon kind="retro" />
      <SourceIcon kind="emu" />
      <SourceIcon kind="folder" />
    </>,
  );
  expect(within(container).queryByLabelText("Sem loja")).toBeTruthy();
  expect(within(container).getByLabelText("Sem loja").innerHTML).toBe(within(container).getByLabelText("Pasta").innerHTML);
  expect(within(container).getByLabelText("Emulador").innerHTML).not.toBe(
    within(container).getByLabelText("Sem loja").innerHTML,
  );
});
