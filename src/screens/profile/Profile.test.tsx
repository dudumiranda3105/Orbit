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
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Profile } from "./Profile";
import type {
  AchievementView,
  AchievementsOverview,
  GameCard,
  GameDetail,
  OverviewGame,
  ProfileView,
} from "../../lib/services/api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => p,
}));
vi.mock("../../components/profile/ProfileStats", () => ({
  ProfileStats: () => <p>painel de estatísticas</p>,
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 16, 22));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime() / 1000;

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
  lastPlayed: at(15),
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
  unlockedAt: at(16),
  origin: "steam",
  ...over,
});

const overviewGame = (id: number, name: string, over: Partial<OverviewGame> = {}): OverviewGame => ({
  id,
  name,
  steamAppid: null,
  cover: null,
  hero: `https://example.com/hero-${id}.jpg`,
  total: 10,
  unlocked: 3,
  closedAt: null,
  ...over,
});

interface SetupOptions {
  profileOver?: Partial<ProfileView>;
  gamesList?: GameCard[];
  timelineList?: AchievementView[];
  overview?: Partial<AchievementsOverview>;
  launchError?: string;
  /** Resposta própria para um comando (rejeição ou promessa que não termina). */
  fail?: Record<string, () => Promise<unknown>>;
}

function setup(opts: SetupOptions = {}) {
  const profile: ProfileView = {
    name: "iSoft",
    avatar: null,
    banner: null,
    bio: "Sou o iSoft,\ngamer de PC.",
    accounts: ["steam", "steam_family", "gog", "folder"],
    accountNames: { steam: "Jogador 7" },
    counts: { games: 50, finished: 23, complete: 19, achievements: 3412, minutes: 112440 },
    favorites: [game(1, "BioShock Infinite"), game(2, "Dark Souls")],
    recent: [{ ...game(3, "Hollow Knight", { unlocked: 12, total: 63 }), rating: 5 }],
    trophies: [],
    playingNow: game(10, "Satisfactory"),
    year: { games: 31, finished: 0, minutes: 48720 },
    highlights: {
      topSource: "steam",
      avgMinutesPerGame: 2220,
      completePct: 54,
      completeCount: 27,
      rarest: null,
    },
    setup: [{ icon: "cpu", name: "AMD Ryzen 5 5600", kind: "Processador" }],
    activity90: [
      { date: "2026-12-15", minutes: 0, unlocks: 0, level: 0 },
      { date: "2026-12-16", minutes: 90, unlocks: 2, level: 2 },
    ],
    ...opts.profileOver,
  };
  const timeline = opts.timelineList ?? [ach(1, "Do you need that?", { unlockedAt: at(16, 18) })];
  const allGames = opts.gamesList ?? [
    game(1, "BioShock Infinite"),
    game(2, "Dark Souls"),
    game(3, "Hollow Knight"),
  ];
  const overview: AchievementsOverview = { games: [], near: [], play: [], ...opts.overview };

  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (opts.fail?.[cmd]) return opts.fail[cmd]();
    if (cmd === "get_profile") return profile;
    if (cmd === "list_games") return allGames;
    if (cmd === "unlock_timeline") return timeline;
    if (cmd === "achievements_overview") return overview;
    if (cmd === "get_game") {
      const id = (args as { id: number }).id;
      return { ...game(id, "Detalhe"), hero: `https://example.com/detail-${id}.jpg` } as GameDetail;
    }
    if (cmd === "launch_game" && opts.launchError) throw opts.launchError;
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

const section = (name: string | RegExp) =>
  screen.getByRole("heading", { name }).closest("section")!;
const stage = () => screen.getByRole("region", { name: "Jogando agora e jogos recentes" });
const images = (el: Element) => [...el.querySelectorAll("img")].map((i) => i.getAttribute("src"));

it("mantém o topo e mostra quatro números e as abas Perfil e Estatísticas", async () => {
  setup();
  await screen.findByRole("heading", { name: "iSoft" });
  const steam = screen.getByRole("img", { name: "Steam · Jogador 7" });
  expect(steam.getAttribute("data-tooltip")).toBe("Jogador 7");
  expect(screen.getByRole("button", { name: "Sair da conta" })).toBeTruthy();

  const numbers = document.querySelector(".pf-numbers")!;
  expect([...numbers.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
    "1.874horas jogadas",
    "3.412conquistas",
    "50jogos",
    "19órbitas fechadas",
  ]);
  expect(screen.queryByText(/finalizados/)).toBeNull();
  expect(screen.queryByText(/Setup|Onde estão suas conquistas|AMD Ryzen/)).toBeNull();

  const tabs = screen.getAllByRole("tab");
  expect(tabs.map((t) => t.textContent)).toEqual(["Perfil", "Estatísticas"]);
  expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(tabs[0].id);

  fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
  expect(tabs[1].getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(tabs[1]);
  expect(screen.getByText("painel de estatísticas")).toBeTruthy();
  fireEvent.keyDown(tabs[1], { key: "ArrowRight" });
  expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  fireEvent.click(tabs[1]);
  expect(screen.getByText("painel de estatísticas")).toBeTruthy();
});

it("põe a bio fora do topo, acima do palco, e ela abre a edição", async () => {
  setup();
  const bio = await screen.findByRole("button", { name: "Sou o iSoft, gamer de PC." });
  expect(bio.closest(".prof-hero")).toBeNull();
  expect(bio.compareDocumentPosition(stage()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(bio);
  expect(await screen.findByRole("heading", { name: "Editar perfil" })).toBeTruthy();
});

it("chama de Jogando agora só o jogo aberto e troca o jogo do palco", async () => {
  setup({
    profileOver: {
      recent: [
        { ...game(10, "Satisfactory"), rating: null },
        { ...game(3, "Hollow Knight", { installed: false, unlocked: 12, total: 63 }), rating: null },
      ],
    },
    overview: { games: [overviewGame(10, "Satisfactory")] },
  });
  await screen.findByRole("heading", { name: "Jogando agora" });
  const rail = within(stage()).getByRole("group", { name: "Jogos recentes" });
  expect(within(rail).getAllByRole("button")).toHaveLength(2);
  expect(within(stage()).getByRole("link", { name: "Satisfactory" }).getAttribute("href")).toBe(
    "/jogo/10",
  );
  await waitFor(() => expect(images(stage())).toContain("https://example.com/hero-10.jpg"));
  expect(invoke).not.toHaveBeenCalledWith("get_game", expect.anything());

  fireEvent.click(within(stage()).getByRole("button", { name: "Jogar" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("launch_game", { id: 10 }));

  fireEvent.focus(within(rail).getByRole("button", { name: /Hollow Knight/ }));
  expect(screen.getByRole("heading", { name: "Jogado recentemente" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Jogando agora" })).toBeNull();
  expect(within(stage()).getByText(/230 h no total, 12 de 63 conquistas/)).toBeTruthy();
  // fora do resumo de conquistas, a arte vem de get_game, só do escolhido
  await waitFor(() => expect(images(stage())).toContain("https://example.com/detail-3.jpg"));
  expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "get_game")).toHaveLength(1);

  fireEvent.click(within(stage()).getByRole("button", { name: "Instalar" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("install_game", { id: 3 }));
});

it("sem jogo aberto o palco diz Jogado recentemente, mostra no máximo 5 e o erro ao jogar", async () => {
  setup({
    profileOver: {
      playingNow: null,
      recent: Array.from({ length: 6 }, (_, i) => ({ ...game(20 + i, "Jogo " + i), rating: null })),
    },
    launchError: "Não deu para abrir",
  });
  await screen.findByRole("heading", { name: "Jogado recentemente" });
  expect(screen.queryByRole("heading", { name: "Jogando agora" })).toBeNull();
  const rail = within(stage()).getByRole("group", { name: "Jogos recentes" });
  expect(within(rail).getAllByRole("button")).toHaveLength(5);
  fireEvent.click(within(stage()).getByRole("button", { name: "Jogar" }));
  expect((await within(stage()).findByRole("alert")).textContent).toBe("Não deu para abrir");
});

it.each([1, 2, 3, 4, 5])("mostra %i favorito(s), cada capa com link e uma só coroa", async (n) => {
  setup({
    profileOver: {
      favorites: Array.from({ length: n }, (_, i) => game(40 + i, "Fav " + (i + 1))),
    },
  });
  await screen.findByRole("heading", { name: "Favoritos" });
  const favs = section("Favoritos");
  const links = within(favs).getAllByRole("link");
  expect(links.map((l) => l.getAttribute("href")).sort()).toEqual(
    Array.from({ length: n }, (_, i) => "/jogo/" + (40 + i)),
  );
  expect(favs.querySelectorAll(".pf-crown")).toHaveLength(1);
  expect(
    within(favs).getByRole("link", { name: "1º favorito, Fav 1, 230 h" }).querySelector(".pf-crown"),
  ).toBeTruthy();
});

it("sem favoritos sugere os 5 mais jogados e fixa ao clicar", async () => {
  setup({
    profileOver: { favorites: [] },
    gamesList: [
      game(11, "Portal 2", { minutes: 400 }),
      game(12, "Satisfactory", { minutes: 13800 }),
      game(13, "Zenless Zone Zero", { minutes: 6180 }),
      game(14, "OBS Studio", { minutes: 4020 }),
      game(15, "Wallpaper Engine", { minutes: 1560 }),
      game(16, "Resident Evil 7", { minutes: 660 }),
    ],
  });
  await screen.findByText("Mostrando os seus mais jogados como sugestão. Clique pra fixar.");
  const favs = section("Favoritos");
  expect(within(favs).getAllByRole("button")).toHaveLength(5);
  fireEvent.click(
    within(favs).getByRole("button", { name: "Fixar Satisfactory como favorito principal" }),
  );
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", { id: 12, patch: { favoriteRank: 1 } }),
  );
  await waitFor(() =>
    expect(
      within(favs).getByRole<HTMLButtonElement>("button", { name: "Fixar Zenless Zone Zero" })
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(within(favs).getByRole("button", { name: "Fixar Zenless Zone Zero" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", { id: 13, patch: { favoriteRank: 2 } }),
  );
});

it("mostra a atividade por dia com horas, conquistas e órbita fechada", async () => {
  const six = Array.from({ length: 6 }, (_, i) =>
    ach(100 + i, "C" + i, { gameId: 1, unlockedAt: at(15, 10 + i) }),
  );
  setup({
    timelineList: six,
    overview: {
      games: [
        overviewGame(1, "Satisfactory", { closedAt: at(15, 15) }),
        overviewGame(2, "Zenless"),
      ],
      play: [
        { day: "2026-12-15", gameId: 1, minutes: 73 },
        { day: "2026-12-16", gameId: 2, minutes: 33 },
      ],
    },
  });
  await screen.findByText("Jogou 1 h 13 min e ganhou 6 conquistas");
  const activity = section("Sua atividade");
  const days = activity.querySelectorAll("li.pf-day");
  expect(days).toHaveLength(2);
  expect(within(days[0] as HTMLElement).getByText("Hoje")).toBeTruthy();
  expect(within(days[0] as HTMLElement).getByText("Jogou 33 min")).toBeTruthy();
  expect(within(days[0] as HTMLElement).getByRole("link").getAttribute("href")).toBe("/jogo/2");
  const yesterday = within(days[1] as HTMLElement);
  expect(yesterday.getByText("Ontem")).toBeTruthy();
  expect(yesterday.getByText("Fechou a órbita")).toBeTruthy();
  expect(yesterday.getByText("+2")).toBeTruthy();
  expect(days[1].querySelectorAll(".ad-noico")).toHaveLength(4);
  expect(yesterday.getByText("1 h 13 min")).toBeTruthy();
  expect(yesterday.getByText("6 conquistas")).toBeTruthy();
});

it("mostra 5 dias e depois mais 10 por vez", async () => {
  setup({
    timelineList: [],
    overview: {
      games: [overviewGame(2, "Zenless")],
      play: Array.from({ length: 16 }, (_, i) => ({
        day: `2026-12-${String(16 - i).padStart(2, "0")}`,
        gameId: 2,
        minutes: 30,
      })),
    },
  });
  await screen.findByRole("button", { name: "Ver dias anteriores" });
  const count = () => section("Sua atividade").querySelectorAll("li.pf-day").length;
  expect(count()).toBe(5);
  fireEvent.click(screen.getByRole("button", { name: "Ver dias anteriores" }));
  expect(count()).toBe(15);
  fireEvent.click(screen.getByRole("button", { name: "Ver dias anteriores" }));
  expect(count()).toBe(16);
  expect(screen.queryByRole("button", { name: "Ver dias anteriores" })).toBeNull();
});

it("na lateral mostra o mapa dos 90 dias com detalhe do dia e as 5 últimas conquistas", async () => {
  setup({
    timelineList: Array.from({ length: 7 }, (_, i) => ach(i + 1, "C" + i, { unlockedAt: at(16 - i) })),
  });
  await screen.findByRole("link", { name: /C0/ });
  const map = section("Seus últimos 90 dias");
  const summary = () => map.querySelector("p")!.textContent;
  expect(summary()).toBe("1 dia jogando e 2 conquistas");
  const cells = map.querySelectorAll("svg g");
  fireEvent.pointerEnter(cells[1]);
  expect(summary()).toBe("16 de dezembro, 1 h 30 min e 2 conquistas");
  fireEvent.pointerEnter(cells[0]);
  expect(summary()).toBe("15 de dezembro, nada por aqui");
  const svg = map.querySelector("svg")!;
  fireEvent.blur(svg);
  fireEvent.focus(svg);
  expect(summary()).toContain("16 de dezembro");
  fireEvent.keyDown(svg, { key: "ArrowUp" });
  expect(summary()).toContain("15 de dezembro");

  const recent = section("Conquistas recentes");
  expect(within(recent).getAllByRole("listitem")).toHaveLength(5);
  expect(within(recent).getByText("Satisfactory, hoje")).toBeTruthy();
  expect(within(recent).getByText("Satisfactory, há 2 dias")).toBeTruthy();
  expect(within(recent).getByRole("link", { name: "Ver todas" }).getAttribute("href")).toBe(
    "/conquistas",
  );
});

it("aguenta o perfil vazio", async () => {
  setup({
    profileOver: {
      bio: "",
      favorites: [],
      recent: [],
      playingNow: null,
      activity90: [{ date: "2026-12-16", minutes: 0, unlocks: 0, level: 0 }],
    },
    gamesList: [],
    timelineList: [],
  });
  const bio = await screen.findByRole("button", { name: "Escreva uma bio" });
  expect(screen.queryByRole("region", { name: "Jogando agora e jogos recentes" })).toBeNull();
  await screen.findByRole("button", { name: /Escolha seus 5 jogos favoritos/ });
  expect(screen.getByText(/começa a encher quando você jogar pelo Orbit/)).toBeTruthy();
  await screen.findByText("O que você jogar e conquistar aparece aqui, dia por dia.");
  expect(screen.getByText("Suas próximas conquistas desbloqueadas aparecem aqui.")).toBeTruthy();
  expect(document.querySelector('img:not([src]), img[src=""]')).toBeNull();
  fireEvent.click(bio);
  expect(await screen.findByRole("heading", { name: "Editar perfil" })).toBeTruthy();
});

it("salva o perfil sem tocar no setup", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: /Editar perfil/ }));
  fireEvent.change(await screen.findByLabelText("Nome"), { target: { value: "Dudu" } });
  expect(screen.queryByText(/setup/i)).toBeNull();
  expect(screen.queryByRole("button", { name: /Detectar do PC/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_profile", {
      patch: expect.objectContaining({ name: "Dudu" }),
    }),
  );
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Editar perfil" })).toBeNull());
  expect(invoke).not.toHaveBeenCalledWith("set_setup", expect.anything());
});

it("mantém o pendente e o erro de jogar ao trocar de miniatura e voltar", async () => {
  let reject = (_: string) => {};
  setup({
    fail: { launch_game: () => new Promise((_, r) => (reject = r)) },
  });
  await screen.findByRole("heading", { name: "Jogando agora" });
  const thumb = (name: string) =>
    within(within(stage()).getByRole("group", { name: "Jogos recentes" })).getByRole("button", {
      name,
    });
  const play = () => within(stage()).getByRole<HTMLButtonElement>("button", { name: "Jogar" });
  fireEvent.click(play());
  await waitFor(() => expect(play().disabled).toBe(true));
  fireEvent.click(thumb("Hollow Knight"));
  expect(play().disabled).toBe(false);
  fireEvent.click(thumb("Satisfactory"));
  expect(play().disabled).toBe(true);
  reject("Não deu para abrir");
  await within(stage()).findByRole("alert");
  fireEvent.click(thumb("Hollow Knight"));
  expect(within(stage()).queryByRole("alert")).toBeNull();
  fireEvent.click(thumb("Satisfactory"));
  expect(within(stage()).getByRole("alert").textContent).toBe("Não deu para abrir");
});

it("clicar numa estrela do mapa não pula para hoje", async () => {
  setup();
  await screen.findByRole("heading", { name: "Seus últimos 90 dias" });
  const map = section("Seus últimos 90 dias");
  const svg = map.querySelector("svg")!;
  fireEvent.pointerEnter(map.querySelectorAll("svg g")[0]);
  fireEvent.focus(svg);
  expect(map.querySelector("p")!.textContent).toContain("15 de dezembro");
});

it("mostra o ano nas conquistas recentes de anos anteriores", async () => {
  setup({
    timelineList: [ach(1, "Antiga", { unlockedAt: new Date(2025, 2, 3, 12).getTime() / 1000 })],
  });
  await screen.findByText("Satisfactory, em 3 de março de 2025");
});

it("avisa nas conquistas recentes enquanto carrega e quando falha", async () => {
  setup({ fail: { unlock_timeline: () => new Promise(() => {}) } });
  await screen.findByRole("heading", { name: "Conquistas recentes" });
  expect(within(section("Conquistas recentes")).getByText("Carregando conquistas…")).toBeTruthy();
  cleanup();
  setup({ fail: { unlock_timeline: () => Promise.reject("boom") } });
  await screen.findByRole("heading", { name: "Conquistas recentes" });
  await within(section("Conquistas recentes")).findByText(
    "Não consegui carregar suas conquistas.",
  );
});

it("sem favoritos e com falha na lista de jogos mostra o erro e tenta de novo", async () => {
  let calls = 0;
  setup({
    profileOver: { favorites: [] },
    fail: {
      list_games: () =>
        ++calls === 1 ? Promise.reject("Falhou a lista") : Promise.resolve([game(11, "Portal 2")]),
    },
  });
  await screen.findByRole("heading", { name: "Favoritos" });
  const favs = section("Favoritos");
  expect((await within(favs).findByRole("alert")).textContent).toContain("Falhou a lista");
  fireEvent.click(within(favs).getByRole("button", { name: "Tentar de novo" }));
  await within(favs).findByRole("button", { name: /Fixar Portal 2/ });
});

it("põe os favoritos no Tab em ordem do 1º ao 5º", async () => {
  setup({
    profileOver: { favorites: Array.from({ length: 5 }, (_, i) => game(40 + i, "Fav " + i)) },
  });
  await screen.findByRole("heading", { name: "Favoritos" });
  expect(
    within(section("Favoritos"))
      .getAllByRole("link")
      .map((l) => l.getAttribute("href")),
  ).toEqual(["/jogo/40", "/jogo/41", "/jogo/42", "/jogo/43", "/jogo/44"]);
});

it.each([["square", "rounded"], ["round", "circle"]] as const)(
  "desenha a foto grande no formato %s",
  async (avatarShape, rim) => {
    setup({ profileOver: { avatar: "https://example.com/a.png", avatarShape } });
    const photo = await screen.findByRole("img", { name: "iSoft" });
    expect(photo.closest(".horizon-rim")!.classList.contains(rim)).toBe(true);
  },
);
