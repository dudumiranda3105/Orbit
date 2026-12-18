// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { it, expect, vi, afterEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { GameDetail } from "./GameDetail";
import type { GameDetail as GameDetailData } from "../lib/api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => p,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const baseGame = (
  over: Partial<GameDetailData> = {},
): GameDetailData => ({
  id: 7,
  name: "Satisfactory",
  cover: null,
  hero: null,
  logo: null,
  sources: ["steam"],
  installed: true,
  hidden: false,
  minutes: 13800,
  unlocked: 1,
  total: 2,
  complete: false,
  lastPlayed: new Date(2026, 11, 17, 12).getTime() / 1000,
  firstPlayed: new Date(2024, 2, 14, 12).getTime() / 1000,
  finished: false,
  rating: null,
  favoriteRank: null,
  folder: "C:\\Games\\Satisfactory",
  rarest: {
    id: 1,
    gameId: 7,
    gameName: "Satisfactory",
    apiName: "rare_1",
    name: "Do you need that?",
    description: "Desbloqueada rara",
    icon: null,
    iconGray: null,
    globalPct: 2.4,
    unlockedAt: new Date(2026, 11, 17, 12).getTime() / 1000,
    origin: "steam",
  },
  achievements: [
    {
      id: 1,
      gameId: 7,
      gameName: "Satisfactory",
      apiName: "rare_1",
      name: "Do you need that?",
      description: "Desbloqueada rara",
      icon: null,
      iconGray: null,
      globalPct: 2.4,
      unlockedAt: new Date(2026, 11, 17, 12).getTime() / 1000,
      origin: "steam",
    },
    {
      id: 2,
      gameId: 7,
      gameName: "Satisfactory",
      apiName: "locked_1",
      name: "Efficiency first",
      description: "Ainda bloqueada",
      icon: null,
      iconGray: null,
      globalPct: 45.2,
      unlockedAt: null,
      origin: "steam",
    },
  ],
  sourceList: [
    {
      id: 11,
      kind: "steam",
      storeId: "526870",
      installDir: "C:\\Games\\Satisfactory",
      exePath: null,
    },
  ],
  epicNotice: false,
  ...over,
});

function show(game: GameDetailData) {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "get_game") return game;
    if (cmd === "pick_image") return "C:\\Orbit\\images\\cover.png";
    if (cmd === "split_source") return 99;
    return undefined;
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/jogo/" + game.id]}>
        <Routes>
          <Route path="/jogo/:id" element={<GameDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("mostra Jogar, filtra conquistas, progresso e cartão Sobre", async () => {
  show(baseGame());
  await screen.findByText("50% completo");
  expect(screen.getByRole("button", { name: "Jogar" })).toBeTruthy();
  expect(screen.getByText("Sobre")).toBeTruthy();
  expect(screen.getByText("Steam")).toBeTruthy();
  expect(screen.getByText("C:\\Games\\Satisfactory")).toBeTruthy();
  expect(screen.getByText(/Do you need that\? \(2,4%\)/)).toBeTruthy();
  expect(screen.getByText(/14 mar 2024/i)).toBeTruthy();
  expect(screen.getByLabelText("Bloqueada")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Desbloqueadas" }));
  expect(screen.getByText("Do you need that?")).toBeTruthy();
  expect(screen.queryByText("Efficiency first")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Bloqueadas" }));
  expect(screen.queryByText("Do you need that?")).toBeNull();
  expect(screen.getByText("Efficiency first")).toBeTruthy();
  expect(document.querySelector(".ar.lock")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Todas" }));
  expect(screen.getByText("Do you need that?")).toBeTruthy();
  expect(screen.getByText("Efficiency first")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Jogar" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("launch_game", { id: 7 }),
  );
});

it("mostra Instalar para jogo Steam não instalado e aviso da Epic", async () => {
  show(
    baseGame({
      installed: false,
      sources: ["steam", "epic"],
      achievements: [],
      unlocked: 0,
      total: 0,
      rarest: null,
      epicNotice: true,
    }),
  );
  const btn = await screen.findByRole("button", { name: "Instalar" });
  expect(
    screen.getByText("Conquistas da Epic ainda não são lidas"),
  ).toBeTruthy();
  fireEvent.click(btn);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("install_game", { id: 7 }),
  );
});

it("executa todas as ações do menu do jogo e separa origens", async () => {
  vi.mocked(open).mockResolvedValue("D:\\Jogos\\Sat\\game.exe");
  show(
    baseGame({
      sources: ["steam", "emu"],
      sourceList: [
        {
          id: 11,
          kind: "steam",
          storeId: "526870",
          installDir: "C:\\Games\\Satisfactory",
          exePath: null,
        },
        {
          id: 22,
          kind: "emu",
          storeId: "goldberg:526870",
          installDir: null,
          exePath: null,
        },
      ],
    }),
  );
  const menuBtn = await screen.findByRole("button", {
    name: "Opções do jogo",
  });
  fireEvent.click(menuBtn);

  fireEvent.click(screen.getByText("Marcar como finalizado"));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", {
      id: 7,
      patch: { finished: true },
    }),
  );

  fireEvent.click(screen.getByRole("button", { name: "4 estrelas" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", {
      id: 7,
      patch: { rating: 4 },
    }),
  );

  fireEvent.click(screen.getByRole("button", { name: "Favorito 2" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", {
      id: 7,
      patch: { favoriteRank: 2 },
    }),
  );

  fireEvent.click(screen.getByText("Trocar capa"));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("pick_image", {
      target: "cover",
      gameId: 7,
    }),
  );
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", {
      id: 7,
      patch: { cover: "C:\\Orbit\\images\\cover.png" },
    }),
  );

  fireEvent.click(screen.getByText("Trocar executável"));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", {
      id: 7,
      patch: { exePath: "D:\\Jogos\\Sat\\game.exe" },
    }),
  );

  fireEvent.click(screen.getByText("Renomear"));
  const input = screen.getByLabelText("Novo nome do jogo");
  fireEvent.change(input, { target: { value: "Satisfactory 1.0" } });
  fireEvent.submit(input.closest("form")!);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", {
      id: 7,
      patch: { name: "Satisfactory 1.0" },
    }),
  );

  fireEvent.click(screen.getByText("Esconder"));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", {
      id: 7,
      patch: { hidden: true },
    }),
  );

  const splitButtons = screen.getAllByRole("button", { name: "Separar" });
  expect(splitButtons).toHaveLength(2);
  fireEvent.click(splitButtons[1]);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("split_source", { sourceId: 22 }),
  );
});
