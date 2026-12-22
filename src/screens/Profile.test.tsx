// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { it, expect, vi, afterEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Profile } from "./Profile";
import type {
  AchievementView,
  GameCard,
  GameDetail,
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

const game = (
  id: number,
  name: string,
  over: Partial<GameCard> = {},
): GameCard => ({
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

const ach = (
  id: number,
  name: string,
  over: Partial<AchievementView> = {},
): AchievementView => ({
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

interface SetupOptions {
  profileOver?: Partial<ProfileView>;
  sessions?: SessionView[];
  gamesList?: GameCard[];
  timelineList?: AchievementView[];
  gameDetail?: Partial<GameDetail> | null;
}

function setup(opts: SetupOptions = {}) {
  const {
    profileOver = {},
    sessions = [],
    gamesList,
    timelineList,
    gameDetail,
  } = opts;

  const profile: ProfileView = {
    name: "iSoft",
    avatar: null,
    banner: null,
    bio: "Sou o iSoft, gamer de PC.",
    accounts: ["steam", "steam_family", "gog", "folder"],
    accountNames: { steam: "Jogador 7" },
    counts: {
      games: 50,
      finished: 23,
      complete: 0,
      achievements: 3412,
      minutes: 112440,
    },
    favorites: [game(1, "BioShock Infinite"), game(2, "Dark Souls")],
    recent: [{ ...game(3, "Hollow Knight", { unlocked: 12, total: 63 }), rating: 5 }],
    trophies: [ach(1, "Do you need that?")],
    playingNow: game(10, "Satisfactory", {
      minutes: 13800,
      unlocked: 26,
      total: 44,
    }),
    year: { games: 31, finished: 0, minutes: 48720 },
    highlights: {
      topSource: "steam",
      avgMinutesPerGame: 2220,
      completePct: 54,
      completeCount: 27,
      rarest: ach(1, "Do you need that?", { globalPct: 2.4 }),
    },
    setup: [{ icon: "cpu", name: "AMD Ryzen 5 5600", kind: "Processador" }],
    activity90: [{ date: "2026-12-16", minutes: 90, unlocks: 2, level: 2 }],
    ...profileOver,
  };

  const stats: StatsView = {
    minutes: 112440,
    games: 50,
    achievements: 3412,
    complete: 27,
    avgCompletion: 71,
    activityYear: [{ date: "2026-12-16", minutes: 90, unlocks: 2, level: 2 }],
    mostPlayed: [{ game: game(10, "Satisfactory"), minutes: 13800 }],
    rarest: [ach(1, "Do you need that?", { globalPct: 2.4 })],
    bySource: [
      { origin: "steam", count: 2611 },
      { origin: "gog", count: 412 },
    ],
  };

  const timeline: AchievementView[] = timelineList ?? [
    ach(1, "Do you need that?", {
      unlockedAt: new Date(2026, 11, 16, 18).getTime() / 1000,
    }),
  ];

  const allGames = gamesList ?? [
    game(1, "BioShock Infinite", { unlocked: 40, total: 80 }),
    game(2, "Dark Souls", { unlocked: 18, total: 41 }),
    game(3, "Hollow Knight", { unlocked: 12, total: 63 }),
  ];

  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "get_profile") return profile;
    if (cmd === "get_stats") return stats;
    if (cmd === "list_games") return allGames;
    if (cmd === "unlock_timeline") return timeline;
    if (cmd === "recent_sessions") return sessions;
    if (cmd === "get_game") {
      if (gameDetail === null) return null;
      const id = (args as { id: number })?.id ?? 10;
      const base =
        allGames.find((g) => g.id === id) ??
        profile.playingNow ??
        game(id, "Satisfactory");
      return {
        ...base,
        hero: "https://example.com/hero.jpg",
        logo: null,
        finished: false,
        rating: null,
        favoriteRank: null,
        firstPlayed: null,
        folder: null,
        rarest: null,
        achievements: [],
        sourceList: [],
        epicNotice: false,
        ...gameDetail,
      } satisfies GameDetail;
    }
    if (cmd === "pick_image") return "C:\\Orbit\\images\\avatar.png";
    return undefined;
  });

  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <Profile />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("exibe o novo topo, números, régua em Jogando agora, coroa no 1º favorito, Onde estão suas conquistas e todas as 5 abas", async () => {
  setup({
    sessions: [
      {
        id: 1,
        gameId: 3,
        gameName: "Hollow Knight",
        startedAt: new Date(2026, 11, 16, 19).getTime() / 1000,
        endedAt: new Date(2026, 11, 16, 20, 30).getTime() / 1000,
        minutes: 90,
      },
    ],
  });

  await screen.findByRole("heading", { name: "iSoft" });
  expect(screen.queryByText(/Nível/i)).toBeNull();
  expect(screen.queryByText("Steam conectada")).toBeNull();
  const steam = screen.getByRole("img", { name: "Steam · Jogador 7" });
  expect(steam.getAttribute("data-tooltip")).toBe("Jogador 7");
  expect(steam.parentElement?.children).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Sair da conta" })).toBeTruthy();

  // Números grandes sem caixinhas e zero com classe .zero
  expect(screen.getByText("1.874")).toBeTruthy();
  expect(screen.getByText("jogadas no total")).toBeTruthy();
  expect(screen.getByText("50")).toBeTruthy();
  expect(screen.getAllByText("finalizados").length).toBeGreaterThanOrEqual(2);
  expect(screen.getByText("completos")).toBeTruthy();
  expect(document.querySelectorAll(".zero").length).toBeGreaterThanOrEqual(2);

  // Bio preenchida
  expect(screen.getByText("Sou o iSoft, gamer de PC.")).toBeTruthy();

  // Jogando agora com régua e botão Jogar
  expect(screen.getByText("Jogando agora")).toBeTruthy();
  expect(screen.getByLabelText("26 de 44 conquistas")).toBeTruthy();
  expect(screen.getByText("26 de 44 conquistas")).toBeTruthy();
  const playBtn = screen.getByRole("button", { name: "Jogar" });
  fireEvent.click(playBtn);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("launch_game", { id: 10 }),
  );

  // Coroa só no primeiro favorito
  const favSection = screen
    .getByRole("heading", { name: /Jogos favoritos/i })
    .closest("section")!;
  expect(favSection.querySelectorAll(".crown")).toHaveLength(1);

  // Onde estão suas conquistas
  const whereSection = screen
    .getByRole("heading", { name: "Onde estão suas conquistas" })
    .closest("section")!;
  await within(whereSection).findByText("BioShock Infinite");
  expect(within(whereSection).getByText("40/80")).toBeTruthy();
  expect(within(whereSection).getByText("18/41")).toBeTruthy();

  // Setup preenchido
  expect(screen.getByText("AMD Ryzen 5 5600")).toBeTruthy();

  // Aba Estatísticas
  fireEvent.click(screen.getByRole("tab", { name: "Estatísticas" }));
  await screen.findByText("média de conclusão");
  expect(screen.getByText("71%")).toBeTruthy();
  expect(screen.getByText("Mais jogados")).toBeTruthy();
  expect(screen.getByText("Conquistas mais raras")).toBeTruthy();
  expect(screen.getByText("Conquistas por origem")).toBeTruthy();

  // Aba Jogos foi removida (já existe a Biblioteca)
  expect(screen.queryByRole("tab", { name: "Jogos" })).toBeNull();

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

it("sugere os 5 mais jogados quando favoritos está vazio e chama update_game com favoriteRank ao clicar", async () => {
  const gamesList = [
    game(11, "Portal 2", { minutes: 400 }),
    game(12, "Satisfactory", { minutes: 13800 }),
    game(13, "Zenless Zone Zero", { minutes: 6180 }),
    game(14, "OBS Studio", { minutes: 4020 }),
    game(15, "Wallpaper Engine", { minutes: 1560 }),
    game(16, "Resident Evil 7", { minutes: 660 }),
  ];

  setup({
    profileOver: { favorites: [] },
    gamesList,
  });

  await screen.findByText(
    "Mostrando os seus mais jogados como sugestão. Clique pra fixar.",
  );

  const favSection = screen
    .getByRole("heading", { name: /Jogos favoritos/i })
    .closest("section")!;
  const slots = within(favSection).getAllByRole("button");
  expect(slots).toHaveLength(5);
  expect(within(slots[0]).getByText("Favorito principal")).toBeTruthy();
  expect(within(slots[1]).getByText("Fixar")).toBeTruthy();

  // O 1º mais jogado é Satisfactory (id 12), o 2º é Zenless Zone Zero (id 13)
  fireEvent.click(slots[0]);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", {
      id: 12,
      patch: { favoriteRank: 1 },
    }),
  );

  fireEvent.click(slots[1]);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", {
      id: 13,
      patch: { favoriteRank: 2 },
    }),
  );
});

it("mostra estados vazios: bio clicável, mapa de atividade vazio, convite Mostre seu PC e perfil sem jogos", async () => {
  setup({
    profileOver: {
      bio: "",
      favorites: [],
      recent: [],
      trophies: [],
      playingNow: null,
      setup: [],
      activity90: [
        { date: "2026-12-15", minutes: 0, unlocks: 0, level: 0 },
        { date: "2026-12-16", minutes: 0, unlocks: 0, level: 0 },
      ],
    },
    gamesList: [],
    timelineList: [],
  });

  const bioBtn = await screen.findByRole("button", { name: /Escreva uma bio/i });
  expect(screen.queryByText("Jogando agora")).toBeNull();
  expect(
    screen.getByRole("button", { name: /Escolha seus 5 jogos favoritos/i }),
  ).toBeTruthy();

  // Estado vazio do mapa de atividade
  expect(
    screen.getByText(/começa a encher quando você jogar pelo Orbit/i),
  ).toBeTruthy();

  // Convite Mostre seu PC no Setup
  const setupInvite = screen.getByRole("button", { name: /Mostre seu PC/i });
  expect(
    within(setupInvite).getByText(
      /Processador, placa de vídeo, controle e o que mais quiser/i,
    ),
  ).toBeTruthy();

  // Clicar na bio vazia abre o EditProfileDialog
  fireEvent.click(bioBtn);
  expect(
    await screen.findByRole("heading", { name: "Editar perfil" }),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Fechar" }));

  // Clicar no convite Mostre seu PC também abre o EditProfileDialog
  fireEvent.click(setupInvite);
  expect(
    await screen.findByRole("heading", { name: "Editar perfil" }),
  ).toBeTruthy();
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
  fireEvent.click(screen.getByRole("button", { name: "Ícone do item 2" }));
  fireEvent.click(screen.getByRole("option", { name: "Placa de vídeo" }));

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
        { icon: "graphics-card", name: "RX 6600", kind: "Placa de vídeo" },
      ],
    }),
  );
});

it("agrupa a régua em até 80 tracinhos quando total > 80 e oferece Instalar para jogo Steam não instalado", async () => {
  setup({
    profileOver: {
      playingNow: game(99, "Halo: The Master Chief Collection", {
        installed: false,
        sources: ["steam"],
        unlocked: 350,
        total: 700,
      }),
    },
  });

  const ruler = await screen.findByLabelText("350 de 700 conquistas");
  expect(ruler.querySelectorAll("i")).toHaveLength(80);
  expect(ruler.querySelectorAll("i.on")).toHaveLength(40);

  const installBtn = screen.getByRole("button", { name: /Instalar/i });
  fireEvent.click(installBtn);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("install_game", { id: 99 }),
  );
});

