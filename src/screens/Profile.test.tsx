// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { it, expect, vi, afterEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Profile } from "./Profile";
import type {
  AchievementView,
  GameCard,
  ProfileView,
  SessionView,
  StatsView,
} from "../lib/api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => p,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const game = (id: number, name: string, over: Partial<GameCard> = {}): GameCard => ({
  id,
  name,
  cover: null,
  sources: ["steam"],
  installed: true,
  hidden: false,
  minutes: 13800,
  unlocked: 26,
  total: 44,
  complete: false,
  lastPlayed: new Date(2026, 11, 15, 12).getTime() / 1000,
  ...over,
});

const ach = (id: number, name: string, over: Partial<AchievementView> = {}): AchievementView => ({
  id,
  gameId: 1,
  gameName: "Satisfactory",
  apiName: "a" + id,
  name,
  description: "Desc " + id,
  icon: null,
  iconGray: null,
  globalPct: 2.4,
  unlockedAt: new Date(2026, 11, 16, 12).getTime() / 1000,
  origin: "steam",
  ...over,
});

function setup(
  profileOver: Partial<ProfileView> = {},
  sessions: SessionView[] = [],
) {
  const profile: ProfileView = {
    name: "iSoft",
    avatar: null,
    banner: null,
    bio: "Sou o iSoft, gamer de PC.",
    accounts: ["steam", "gog"],
    counts: {
      games: 50,
      finished: 23,
      complete: 27,
      achievements: 3412,
      minutes: 112440,
    },
    favorites: [game(1, "BioShock Infinite"), game(2, "Dark Souls")],
    recent: [{ ...game(3, "Hollow Knight"), rating: 5 }],
    trophies: [ach(1, "Do you need that?")],
    playingNow: game(1, "Satisfactory"),
    year: { games: 31, finished: 11, minutes: 48720 },
    highlights: {
      topSource: "steam",
      avgMinutesPerGame: 2220,
      completePct: 54,
      completeCount: 27,
      rarest: ach(1, "Do you need that?", { globalPct: 2.4 }),
    },
    setup: [{ icon: "cpu", name: "AMD Ryzen 5 5600", kind: "Processador" }],
    activity90: [
      { date: "2026-12-16", minutes: 90, unlocks: 2, level: 2 },
    ],
    ...profileOver,
  };

  const stats: StatsView = {
    minutes: 112440,
    games: 50,
    achievements: 3412,
    complete: 27,
    avgCompletion: 71,
    activityYear: [{ date: "2026-12-16", minutes: 90, unlocks: 2, level: 2 }],
    mostPlayed: [{ game: game(1, "Satisfactory"), minutes: 13800 }],
    rarest: [ach(1, "Do you need that?", { globalPct: 2.4 })],
    bySource: [
      { origin: "steam", count: 2611 },
      { origin: "gog", count: 412 },
    ],
  };

  const timeline: AchievementView[] = [
    ach(1, "Do you need that?", {
      unlockedAt: new Date(2026, 11, 16, 18).getTime() / 1000,
    }),
  ];

  const allGames = [game(1, "BioShock Infinite"), game(2, "Dark Souls"), game(3, "Hollow Knight")];

  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "get_profile") return profile;
    if (cmd === "get_stats") return stats;
    if (cmd === "list_games") return allGames;
    if (cmd === "unlock_timeline") return timeline;
    if (cmd === "recent_sessions") return sessions;
    if (cmd === "pick_image") return "C:\\Orbit\\images\\avatar.png";
    return undefined;
  });

  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Profile />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("exibe cabeçalho sem Nível, aba Perfil com coroa só no 1º favorito e todas as abas", async () => {
  setup({}, [
    {
      id: 1,
      gameId: 3,
      gameName: "Hollow Knight",
      startedAt: new Date(2026, 11, 16, 19).getTime() / 1000,
      endedAt: new Date(2026, 11, 16, 20, 30).getTime() / 1000,
      minutes: 90,
    },
  ]);

  await screen.findByRole("heading", { name: "iSoft" });
  expect(screen.queryByText(/Nível/i)).toBeNull();
  expect(screen.getByText("50")).toBeTruthy();
  expect(screen.getAllByText("Finalizados").length).toBeGreaterThanOrEqual(2);
  expect(screen.getByText("Completos")).toBeTruthy();
  expect(screen.getByText("3,4 mil")).toBeTruthy();
  expect(screen.getByText("1.874 h")).toBeTruthy();
  expect(screen.getByText("Sou o iSoft, gamer de PC.")).toBeTruthy();
  expect(screen.getByText("Jogando agora")).toBeTruthy();
  expect(screen.getByText("AMD Ryzen 5 5600")).toBeTruthy();

  // Coroa só no primeiro favorito
  expect(document.querySelectorAll(".crown")).toHaveLength(1);
  expect(screen.getByText("★★★★★")).toBeTruthy();

  // Aba Estatísticas
  fireEvent.click(screen.getByRole("tab", { name: "Estatísticas" }));
  await screen.findByText("média de conclusão");
  expect(screen.getByText("71%")).toBeTruthy();
  expect(screen.getByText("Mais jogados")).toBeTruthy();
  expect(screen.getByText("Conquistas mais raras")).toBeTruthy();
  expect(screen.getByText("Conquistas por origem")).toBeTruthy();

  // Aba Jogos
  fireEvent.click(screen.getByRole("tab", { name: "Jogos" }));
  await screen.findByText("BioShock Infinite");

  // Aba Conquistas
  fireEvent.click(screen.getByRole("tab", { name: "Conquistas" }));
  await screen.findByText("Do you need that?");

  // Aba Atividade (sessões e conquistas em ordem de data)
  fireEvent.click(screen.getByRole("tab", { name: "Atividade" }));
  await screen.findByText("Sessão registrada pelo Orbit");
  const sessionLink = screen.getByRole("link", { name: "Hollow Knight" });
  const unlockTitle = screen.getByText("Do you need that?");
  expect(
    Boolean(
      sessionLink.compareDocumentPosition(unlockTitle) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ),
  ).toBe(true);
});

it("mostra convites quando o perfil está vazio e oculta Jogando agora sem jogo", async () => {
  setup({
    bio: "",
    favorites: [],
    recent: [],
    trophies: [],
    playingNow: null,
    setup: [],
  });

  await screen.findByText("Escreva uma bio");
  expect(screen.getByText("Escolha seus 5 jogos favoritos")).toBeTruthy();
  expect(screen.getByText("Adicione seu setup")).toBeTruthy();
  expect(screen.queryByText("Jogando agora")).toBeNull();
});

it("edita perfil e salva updateProfile e setSetup", async () => {
  setup();
  const editBtn = await screen.findByRole("button", { name: /Editar perfil/ });
  fireEvent.click(editBtn);

  const nameInput = await screen.findByLabelText("Nome");
  fireEvent.change(nameInput, { target: { value: "Dudu" } });
  fireEvent.change(screen.getByLabelText("Bio"), {
    target: { value: "Nova bio do Orbit." },
  });

  fireEvent.click(screen.getByRole("button", { name: /Adicionar item/ }));
  const itemNames = screen.getAllByPlaceholderText("Nome do componente");
  fireEvent.change(itemNames[1], { target: { value: "RX 6600" } });
  const itemKinds = screen.getAllByPlaceholderText("Tipo (ex.: Processador)");
  fireEvent.change(itemKinds[1], { target: { value: "Placa de vídeo" } });

  fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));

  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_profile", {
      patch: expect.objectContaining({
        name: "Dudu",
        bio: "Nova bio do Orbit.",
      }),
    }),
  );
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_setup", {
      items: [
        { icon: "cpu", name: "AMD Ryzen 5 5600", kind: "Processador" },
        { icon: "cpu", name: "RX 6600", kind: "Placa de vídeo" },
      ],
    }),
  );
});
