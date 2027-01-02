// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { it, expect, vi, afterEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { GameDetail } from "./GameDetail";
import type { AchievementView, GameDetail as GameDetailData } from "../../lib/services/api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => p,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});

const at = (y: number, m: number, d: number) => new Date(y, m, d, 12).getTime() / 1000;

const ach = (id: number, over: Partial<AchievementView> = {}): AchievementView => ({
  id,
  gameId: 7,
  gameName: "Satisfactory",
  apiName: "a" + id,
  name: "Conquista " + id,
  description: "Descrição " + id,
  icon: null,
  iconGray: null,
  globalPct: 50,
  unlockedAt: null,
  origin: "steam",
  ...over,
});

const rare = ach(1, {
  name: "Do you need that?",
  description: "Desbloqueada rara",
  globalPct: 2.4,
  unlockedAt: at(2026, 11, 17),
});
const locked = ach(2, { name: "Efficiency first", description: "Ainda bloqueada", globalPct: 45.2 });

const baseGame = (over: Partial<GameDetailData> = {}): GameDetailData => ({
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
  lastPlayed: at(2026, 11, 17),
  firstPlayed: at(2024, 2, 14),
  finished: false,
  rating: null,
  favoriteRank: null,
  folder: "C:\\Games\\Satisfactory",
  rarest: rare,
  achievements: [rare, locked],
  sourceList: [
    { id: 11, kind: "steam", storeId: "526870", installDir: "C:\\Games\\Satisfactory", exePath: null },
  ],
  epicNotice: false,
  platform: null,
  ...over,
});

const withList = (achievements: AchievementView[], over: Partial<GameDetailData> = {}) =>
  baseGame({
    achievements,
    total: achievements.length,
    unlocked: achievements.filter((a) => a.unlockedAt !== null).length,
    rarest: null,
    ...over,
  });

function show(...games: GameDetailData[]) {
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "get_game") return games.find((g) => g.id === (args as { id: number }).id);
    if (cmd === "pick_image") return "C:\\Orbit\\images\\cover.png";
    if (cmd === "split_source") return 99;
    return undefined;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/jogo/" + games[0].id]}>
        {games.length > 1 &&
          games.map((g) => (
            <Link key={g.id} to={"/jogo/" + g.id}>
              ir ao {g.id}
            </Link>
          ))}
        <Routes>
          <Route path="/jogo/:id" element={<GameDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const ready = () => screen.findByRole("heading", { level: 1 });
const names = () => [...document.querySelectorAll(".gd-row b")].map((b) => b.textContent);
const tab = (name: string) =>
  screen.getByRole("button", { name: new RegExp("^" + name + "\\s*\\d+$") });
const about = () => screen.getByRole("heading", { name: "Sobre" }).closest("section")!;

it("mostra o topo com nome, Jogar, horas e conquistas", async () => {
  show(baseGame());
  expect((await ready()).textContent).toBe("Satisfactory");
  expect(screen.getByText("230")).toBeTruthy();
  expect(screen.getByText("horas jogadas")).toBeTruthy();
  expect(document.querySelector(".gd-nums")!.textContent).toContain("1/2");
  expect(document.querySelector(".gd-art img")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Jogar" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("launch_game", { id: 7 }));
});

it("usa o logo dentro do h1 e volta ao nome se ele falhar", async () => {
  show(baseGame({ logo: "https://x/logo.png", hero: "https://x/hero.jpg" }));
  const h1 = await ready();
  const img = within(h1).getByRole("img", { name: "Satisfactory" });
  fireEvent.error(img);
  expect(h1.textContent).toBe("Satisfactory");
  const art = document.querySelector(".gd-art img")!;
  fireEvent.error(art);
  expect(document.querySelector(".gd-art img")).toBeNull();
});

it("some com o botão quando não há como jogar e mostra Instalar na Steam", async () => {
  show(baseGame({ installed: false, sources: ["epic"] }));
  await ready();
  expect(screen.queryByRole("button", { name: /Jogar|Instalar/ })).toBeNull();
  cleanup();
  show(baseGame({ installed: false, achievements: [], total: 0, unlocked: 0, epicNotice: true }));
  const btn = await screen.findByRole("button", { name: "Instalar" });
  expect(screen.getByText("Conquistas da Epic ainda não são lidas")).toBeTruthy();
  expect(document.querySelector(".gd-climb")).toBeNull();
  fireEvent.click(btn);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("install_game", { id: 7 }));
});

it("grava a nota no topo e clicar na atual tira", async () => {
  show(baseGame({ rating: 4 }));
  await ready();
  expect(screen.getByRole("button", { name: "4 estrelas" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "2 estrelas" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", { id: 7, patch: { rating: 2 } }),
  );
  fireEvent.click(screen.getByRole("button", { name: "4 estrelas" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", { id: 7, patch: { rating: null } }),
  );
});

it("executa todas as ações do menu do jogo e separa origens", async () => {
  vi.mocked(open).mockResolvedValue("D:\\Jogos\\Sat\\game.exe");
  show(
    baseGame({
      sources: ["steam", "emu"],
      sourceList: [
        { id: 11, kind: "steam", storeId: "526870", installDir: "C:\\Games\\Satisfactory", exePath: null },
        { id: 22, kind: "emu", storeId: "goldberg:526870", installDir: null, exePath: null },
      ],
    }),
  );
  const menuBtn = await screen.findByRole("button", { name: "Opções do jogo" });
  fireEvent.click(menuBtn);
  const called = (patch: object) =>
    waitFor(() => expect(invoke).toHaveBeenCalledWith("update_game", { id: 7, patch }));

  fireEvent.click(screen.getByText("Marcar como finalizado"));
  await called({ finished: true });
  fireEvent.click(screen.getByRole("button", { name: "Favorito 2" }));
  await called({ favoriteRank: 2 });
  fireEvent.click(screen.getByText("Trocar capa"));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("pick_image", { target: "cover", gameId: 7 }),
  );
  await called({ cover: "C:\\Orbit\\images\\cover.png" });
  fireEvent.click(screen.getByText("Trocar executável"));
  await called({ exePath: "D:\\Jogos\\Sat\\game.exe" });
  fireEvent.click(screen.getByText("Renomear"));
  const input = screen.getByLabelText("Novo nome do jogo");
  fireEvent.change(input, { target: { value: "Satisfactory 1.0" } });
  fireEvent.submit(input.closest("form")!);
  await called({ name: "Satisfactory 1.0" });
  fireEvent.click(screen.getByText("Esconder"));
  await called({ hidden: true });

  const splitButtons = screen.getAllByRole("button", { name: "Separar" });
  expect(splitButtons).toHaveLength(2);
  fireEvent.click(splitButtons[1]);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("split_source", { sourceId: 22 }));

  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByText("Trocar capa")).toBeNull();
  expect(document.activeElement).toBe(menuBtn);
});

const three = [
  ach(1, { name: "Beta", unlockedAt: at(2026, 0, 1), globalPct: 5 }),
  ach(2, { name: "Alfa", unlockedAt: at(2026, 0, 3), globalPct: 60 }),
  ach(3, { name: "Gama", globalPct: 10, description: "" }),
  ach(4, { name: "Delta", globalPct: 70, description: "achar o tesouro" }),
];

it("abas, busca, ordenação, títulos e limpar filtros", async () => {
  show(withList(three));
  await ready();
  expect(names()).toEqual(["Delta", "Gama", "Alfa", "Beta"]);
  expect(screen.getByRole("heading", { name: "Faltam 2" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "2 conquistadas" })).toBeTruthy();
  expect(tab("Todas").textContent).toBe("Todas4");

  fireEvent.click(tab("Conquistadas"));
  expect(names()).toEqual(["Alfa", "Beta"]);
  fireEvent.click(tab("Faltam"));
  expect(names()).toEqual(["Delta", "Gama"]);
  fireEvent.click(tab("Todas"));

  const sort = (label: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Ordenar conquistas" }));
    fireEvent.click(screen.getByRole("option", { name: label }));
  };
  sort("Mais raras");
  expect(names()).toEqual(["Gama", "Delta", "Beta", "Alfa"]);
  sort("Nome");
  expect(names()).toEqual(["Delta", "Gama", "Alfa", "Beta"]);

  const search = screen.getByRole("searchbox", { name: "Buscar conquista" });
  fireEvent.change(search, { target: { value: "tesouro" } });
  expect(names()).toEqual(["Delta"]);
  expect(screen.getByRole("heading", { name: "Falta 1" })).toBeTruthy();
  fireEvent.change(search, { target: { value: "nada disso" } });
  expect(screen.getByText("Nenhuma conquista encontrada.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));
  expect(names()).toHaveLength(4);
  expect((search as HTMLInputElement).value).toBe("");
});

it("Sem spoiler esconde só as que faltam, com Revelar, e lembra a escolha", async () => {
  show(baseGame());
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "Sem spoiler" }));
  expect(localStorage.getItem("orbit.achievements.hideSpoilers")).toBe("1");
  expect(screen.queryByText("Ainda bloqueada")).toBeNull();
  expect(screen.getByText("Descrição escondida")).toBeTruthy();
  expect(screen.getByText("Desbloqueada rara")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Revelar" }));
  expect(screen.getByText("Ainda bloqueada")).toBeTruthy();
});

it("mostra a origem na linha só com mais de uma origem ou emulador", async () => {
  show(baseGame());
  await ready();
  expect(document.querySelector(".gd-row [aria-label=Steam]")).toBeNull();
  cleanup();
  show(baseGame({ sources: ["steam", "gog"] }));
  await ready();
  expect(document.querySelectorAll(".gd-row [aria-label=Steam]")).toHaveLength(1);
});

it("escreve onde a conquista foi pega, embaixo da descrição", async () => {
  const both = ach(1, {
    unlockedAt: at(2026, 11, 24),
    origins: [
      { origin: "steam", unlockedAt: at(2026, 11, 25) },
      { origin: "emu", unlockedAt: at(2026, 11, 24) },
    ],
  });
  show(withList([both, ach(2)], { sources: ["steam", "emu"] }));
  await ready();
  const text = screen.getByText("Conquista pega na Steam, em 25/12/2026");
  expect(text.closest(".gd-meta")).toBeNull();
  expect(screen.getByText("Antes, no Orbit, em 24/12/2026")).toBeTruthy();
  expect(document.querySelectorAll(".gd-origin")).toHaveLength(1);
});

it("jogo só da Steam continua sem o texto de origem", async () => {
  show(baseGame());
  await ready();
  expect(screen.queryByText(/Conquista pega/)).toBeNull();
});

const climbing = [
  ach(1, { name: "Um", unlockedAt: at(2026, 0, 1) }),
  ach(2, { name: "Dois", unlockedAt: at(2026, 0, 5) }),
  ach(3, { name: "Três", unlockedAt: at(2026, 0, 5) }),
  ach(4, { name: "Quatro" }),
];
const plot = () => screen.getByRole("application", { name: /Conquistas por dia/ });
const flashed = () => [...document.querySelectorAll("[data-flash] b")].map((b) => b.textContent);

it("clicar num dia limpa os filtros e destaca as conquistas dele", async () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  show(withList(climbing));
  await ready();
  fireEvent.click(tab("Faltam"));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Quatro" } });
  // largura 1228 no jsdom: o segundo dia fica em x = 20 + 1188 * 0,75 = 911
  fireEvent.click(plot(), { clientX: 900, detail: 1 });
  expect(tab("Todas").getAttribute("aria-pressed")).toBe("true");
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
  expect(flashed().sort()).toEqual(["Dois", "Três"]);
  expect(scroll).toHaveBeenCalled();
  expect(document.activeElement?.classList.contains("gd-row")).toBe(false);
  fireEvent.click(plot(), { clientX: 100, detail: 1 });
  expect(flashed()).toEqual(["Um"]);
});

it("o gráfico anda pelo teclado, anuncia o dia e Enter leva à lista", async () => {
  Element.prototype.scrollIntoView = vi.fn();
  show(withList(climbing));
  await ready();
  const live = () => document.querySelector(".gd-climb [aria-live]")!.textContent;
  expect(plot().getAttribute("tabindex")).toBe("0");
  expect(plot().getAttribute("aria-roledescription")).toBe("gráfico");
  fireEvent.focus(plot());
  expect(live()).toBe("5 de janeiro de 2026: 2 conquistas, 75% do jogo");
  fireEvent.keyDown(plot(), { key: "ArrowLeft" });
  expect(live()).toBe("1 de janeiro de 2026: 1 conquista, 25% do jogo");
  fireEvent.keyDown(plot(), { key: "ArrowRight" });
  expect(live()).toBe("5 de janeiro de 2026: 2 conquistas, 75% do jogo");
  fireEvent.keyDown(plot(), { key: "Home" });
  fireEvent.keyDown(plot(), { key: "Enter" });
  expect(flashed()).toEqual(["Um"]);
  const row = document.querySelector<HTMLElement>("[data-flash]")!;
  expect(document.activeElement).toBe(row);
  expect(row.tabIndex).toBe(-1);
});

it("ativar o gráfico sem ponteiro vai ao dia selecionado, ou ao último", async () => {
  Element.prototype.scrollIntoView = vi.fn();
  show(withList(climbing));
  await ready();
  fireEvent.click(plot());
  expect(flashed().sort()).toEqual(["Dois", "Três"]);
  expect(document.activeElement).toBe(document.querySelector("[data-flash]"));
  fireEvent.keyDown(plot(), { key: "Home" });
  fireEvent.click(plot());
  expect(flashed()).toEqual(["Um"]);
});

it("a descrição visível pode ser lida inteira, sem revelar a escondida", async () => {
  localStorage.setItem("orbit.achievements.hideSpoilers", "1");
  show(baseGame());
  await ready();
  expect(screen.getByText("Desbloqueada rara").getAttribute("title")).toBe("Desbloqueada rara");
  expect(document.querySelector('[title="Ainda bloqueada"]')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Revelar" }));
  expect(screen.getByText("Ainda bloqueada").getAttribute("title")).toBe("Ainda bloqueada");
});

it("a mais rara do Sobre sai das conquistadas com porcentagem", async () => {
  show(
    withList(
      [
        ach(1, { name: "Zerada", unlockedAt: at(2026, 0, 1), globalPct: 0 }),
        ach(2, { name: "Comum", unlockedAt: at(2026, 0, 2), globalPct: 60 }),
        ach(3, { name: "Rara", unlockedAt: at(2026, 0, 3), globalPct: 4 }),
        ach(4, { name: "Falta", globalPct: 0.1 }),
      ],
      { rarest: ach(4, { name: "Falta", globalPct: 0.1 }) },
    ),
  );
  await ready();
  expect(about().textContent).toContain("Mais raraRara 4,0%");
});

it("tirar a nota apaga as estrelas mesmo com o ponteiro em cima", async () => {
  const game = baseGame({ rating: 4 });
  show(game);
  await ready();
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "get_game" ? { ...game, rating: null } : undefined,
  );
  const star = screen.getByRole("button", { name: "4 estrelas" });
  fireEvent.pointerEnter(star);
  fireEvent.click(star);
  await waitFor(() => expect(star.getAttribute("aria-pressed")).toBe("false"));
  expect(document.querySelectorAll(".gd-rating .gd-on")).toHaveLength(0);
});

it("com 0 ganhas mostra só o tracejado e a frase", async () => {
  show(withList([ach(1), ach(2)]));
  await ready();
  expect(screen.getByText("Sua primeira conquista aparece aqui.")).toBeTruthy();
  expect(document.querySelector(".gd-rest")).toBeTruthy();
  expect(document.querySelector(".gd-curve")).toBeNull();
  expect(screen.queryByRole("application")).toBeNull();
});

it("conquista sem data conta no total e não inventa dia", async () => {
  show(withList([ach(1, { unlockedAt: 0 }), ach(2)]));
  await ready();
  expect(screen.getByText("Suas conquistas não têm data registrada.")).toBeTruthy();
  expect(screen.getByText("conquistada")).toBeTruthy();
});

const NO_RECORD = "Esta versão do jogo não registra conquistas que o Orbit consiga ler.";
const unread = (over: Partial<GameDetailData> = {}) =>
  withList([locked], { sources: ["manual"], ...over });

it("avisa quando o jogo de fora das lojas já foi aberto e não registra conquistas", async () => {
  show(unread());
  await ready();
  expect(screen.getByText(NO_RECORD)).toBeTruthy();
});

it.each<[string, GameDetailData]>([
  ["é de loja", unread({ sources: ["manual", "steam"] })],
  ["é da família Steam", unread({ sources: ["steam_family"] })],
  ["é da Epic", unread({ sources: ["epic"] })],
  ["é da GOG", unread({ sources: ["gog"] })],
  ["tem save lido", unread({ sources: ["emu", "manual"] })],
  ["tem conquista ganha", withList([rare, locked], { sources: ["manual"] })],
  ["nunca foi aberto", unread({ minutes: 0, lastPlayed: null })],
  ["não tem lista", withList([], { sources: ["manual"] })],
])("não avisa sobre registro quando o jogo %s", async (_, game) => {
  show(game);
  await ready();
  expect(screen.queryByText(NO_RECORD)).toBeNull();
});

it("jogo sem conquistas: sem Subida, só as horas", async () => {
  show(withList([], { minutes: 60, folder: null }));
  await ready();
  expect(screen.getByText("Este jogo não tem conquistas.")).toBeTruthy();
  expect(screen.getByText("hora jogada")).toBeTruthy();
  expect(document.querySelector(".gd-climb")).toBeNull();
  expect(document.querySelector(".gd-nums")!.textContent).not.toContain("conquistas");
});

it("Sobre mostra só o que existe", async () => {
  show(
    baseGame({
      finished: true,
      favoriteRank: 3,
      steamAppid: 526870,
      lastSession: { startedAt: 0, endedAt: 1, minutes: 120, unlocks: 1 },
      sharedBy: [{ steamId: "1", name: "Ana", avatar: null }],
    }),
  );
  await ready();
  const text = about().textContent!;
  for (const piece of [
    "Última vez jogado",
    "2 h, 1 conquista",
    "Primeira vez jogado14 de março de 2024",
    "Primeira conquista17 de dezembro de 2026",
    "Do you need that? 2,4%",
    "OrigemSteam",
    "Compartilhado por",
    "SituaçãoFinalizado",
    "Favorito3º da sua lista",
    "Página na Steam",
    "Guias",
  ])
    expect(text).toContain(piece);
  expect(screen.getByTitle("C:\\Games\\Satisfactory").textContent).toBe("C:\\Games\\Satisfactory");
  cleanup();

  show(withList([ach(1)], { folder: null, lastPlayed: null, firstPlayed: null }));
  await ready();
  expect(about().textContent).toBe("SobreOrigemSteam");
});

it("erro ao abrir a pasta aparece como alerta", async () => {
  show(baseGame());
  await ready();
  vi.mocked(invoke).mockRejectedValueOnce("sem pasta");
  fireEvent.click(screen.getByRole("button", { name: "Abrir pasta" }));
  expect((await screen.findByRole("alert")).textContent).toBe("sem pasta");
});

it("trocar de jogo reinicia filtros, menu e gráfico, mesmo com o outro já em cache", async () => {
  show(withList(climbing), withList(climbing, { id: 8, name: "Outro" }));
  const go = async (id: number, name: string) => {
    fireEvent.click(screen.getByRole("link", { name: "ir ao " + id }));
    await screen.findByRole("heading", { level: 1, name });
  };
  await ready();
  await go(8, "Outro");
  await go(7, "Satisfactory");
  fireEvent.click(tab("Faltam"));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Qua" } });
  fireEvent.click(screen.getByRole("button", { name: "Opções do jogo" }));
  fireEvent.focus(plot());
  await go(8, "Outro");
  expect(tab("Todas").getAttribute("aria-pressed")).toBe("true");
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
  expect(screen.queryByText("Trocar capa")).toBeNull();
  expect(document.querySelector(".gd-pop")).toBeNull();
});

it("erro ao carregar oferece tentar de novo", async () => {
  vi.mocked(invoke).mockRejectedValue("quebrou");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/jogo/7"]}>
        <Routes>
          <Route path="/jogo/:id" element={<GameDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect((await screen.findByRole("alert")).textContent).toBe("quebrou");
  expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
});

it("quem usa o app não aparece como quem compartilha", async () => {
  const ana = { steamId: "1", name: "Ana", avatar: null };
  const me = { steamId: "2", name: "Eu", avatar: null };
  const open = async (sharedBy: (typeof ana)[]) => {
    show(baseGame({ sharedBy }));
    const base = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, args) =>
      cmd === "get_settings" ? { steamId: "2" } : base(cmd, args),
    );
    await ready();
  };
  await open([me]);
  await waitFor(() => expect(about().textContent).not.toContain("Compartilhado por"));
  cleanup();
  await open([me, ana]);
  await waitFor(() => expect(about().textContent).toContain("Também têm"));
  expect(about().textContent).not.toContain("Compartilhado por");
});

it("conquista secreta esconde a descrição até revelar, mesmo sem Sem spoiler", async () => {
  const secret = ach(3, { name: "Segredo", description: "O fim da história", hidden: true });
  const bare = ach(4, { name: "Sem texto", description: "", hidden: true });
  show(baseGame({ achievements: [secret, bare] }));
  await ready();
  expect(screen.queryByText("O fim da história")).toBeNull();
  expect(screen.queryByTitle("O fim da história")).toBeNull();
  expect(screen.getByText("Conquista secreta")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Revelar" }));
  expect(screen.getByText("O fim da história")).toBeTruthy();
});

it("conquista secreta já ganha mostra a descrição", async () => {
  const won = ach(3, { description: "O fim da história", hidden: true, unlockedAt: at(2026, 11, 17) });
  show(baseGame({ achievements: [won] }));
  await ready();
  expect(screen.getByText("O fim da história")).toBeTruthy();
  expect(screen.queryByText("Conquista secreta")).toBeNull();
});

it("a busca não acha conquista secreta que falta pela descrição, só pelo nome", async () => {
  const secret = ach(3, { name: "Segredo", description: "O fim da história", hidden: true });
  const won = ach(4, { name: "Ganha", description: "Outra história", hidden: true, unlockedAt: at(2026, 11, 17) });
  show(baseGame({ achievements: [secret, won] }));
  await ready();
  const search = screen.getByRole("searchbox", { name: "Buscar conquista" });
  fireEvent.change(search, { target: { value: "história" } });
  expect(names()).toEqual(["Ganha"]);
  fireEvent.change(search, { target: { value: "segredo" } });
  expect(names()).toEqual(["Segredo"]);
});

const lost = (over: Partial<GameDetailData> = {}) =>
  baseGame({
    sources: ["manual"],
    needsIdentify: true,
    steamAppid: null,
    sourceList: [{ id: 12, kind: "manual", storeId: "x", installDir: null, exePath: null }],
    ...over,
  });
const match = { appid: 526870, name: "Satisfactory da Steam", cover: "c", wide: null };

function identify(game: GameDetailData, kept = 7, fail = false) {
  show(game, baseGame({ id: 9, name: "Juntado" }));
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "identify_game") return { status: "suggestion", matches: [match], names: [] };
    if (cmd === "set_game_appid") {
      if (fail) throw "Não deu para gravar.";
      return { gameId: kept };
    }
    if (cmd === "dismiss_identify" && fail) throw "Não deu para guardar.";
    return base(cmd, args);
  });
}
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

it("pergunta qual é o jogo e grava o escolhido sem trocar o nome", async () => {
  identify(lost());
  await click("Identificar");
  expect(screen.getByRole("dialog")).toBeTruthy();
  await click("É este");
  expect(invoke).toHaveBeenCalledWith("identify_game", { gameId: 7 });
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_game_appid", {
      gameId: 7,
      appid: 526870,
      name: undefined,
    }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("nome provisório recebe o da Steam e o jogo juntado abre no lugar", async () => {
  identify(lost({ name: "Jogo 12" }), 9);
  await click("Identificar");
  await click("É este");
  expect(await screen.findByRole("heading", { level: 1, name: "Juntado" })).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith("set_game_appid", {
    gameId: 7,
    appid: 526870,
    name: "Satisfactory da Steam",
  });
});

it("erro ao gravar aparece no diálogo sem fechar", async () => {
  identify(lost(), 7, true);
  await click("Identificar");
  await click("É este");
  const dialog = await screen.findByRole("dialog");
  expect((await within(dialog).findByRole("alert")).textContent).toBe("Não deu para gravar.");
});

it("Não perguntar mais some na hora", async () => {
  identify(lost());
  await click("Não perguntar mais");
  expect(screen.queryByText("Qual é este jogo?")).toBeNull();
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("dismiss_identify", { gameId: 7 }));
});

it("Não perguntar mais volta com aviso se der erro", async () => {
  identify(lost(), 7, true);
  await click("Não perguntar mais");
  expect((await screen.findByRole("alert")).textContent).toBe("Não deu para guardar.");
  expect(screen.getByText("Qual é este jogo?")).toBeTruthy();
});

it("menu identifica ou troca só jogo sem loja", async () => {
  identify(lost({ needsIdentify: false }));
  await click("Opções do jogo");
  await click("Identificar jogo");
  expect(screen.getByRole("dialog")).toBeTruthy();
  cleanup();
  identify(lost({ needsIdentify: false, steamAppid: 5 }));
  await click("Opções do jogo");
  await click("Trocar jogo da Steam");
  expect(await screen.findByText("As conquistas que você já ganhou são mantidas.")).toBeTruthy();
  const none = await screen.findByRole<HTMLButtonElement>("button", { name: "Escolha um jogo" });
  expect(none.disabled).toBe(true);
  cleanup();
  identify(baseGame());
  await click("Opções do jogo");
  expect(screen.queryByRole("button", { name: /Identificar jogo|Trocar jogo da Steam/ })).toBeNull();
});

it("na junção, o jogo antigo sai do cache", async () => {
  const remove = vi.spyOn(QueryClient.prototype, "removeQueries");
  identify(lost(), 9);
  await click("Identificar");
  await click("É este");
  await waitFor(() => expect(remove).toHaveBeenCalledWith({ queryKey: ["game", 7] }));
  remove.mockRestore();
});

it("o erro de gravação some quando a pessoa muda a busca ou a escolha", async () => {
  identify(lost(), 7, true);
  await click("Identificar");
  await click("É este");
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByRole("alert");
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "x" } });
  await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());
  fireEvent.click(within(dialog).getByRole("radio"));
  await click("Usar " + match.name);
  await within(dialog).findByRole("alert");
  fireEvent.click(within(dialog).getByRole("radio"));
  await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());
});

it("dispensar a faixa leva o foco para as opções do jogo", async () => {
  identify(lost());
  await click("Não perguntar mais");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Opções do jogo" }));
});

it("Steam e Steam Família são a mesma loja: a linha não diz a origem", async () => {
  const won = ach(1, { unlockedAt: at(2026, 11, 24) });
  show(withList([won, ach(2)], { sources: ["steam", "steam_family"] }));
  await ready();
  expect(screen.queryByText(/Conquista pega/)).toBeNull();
  expect(document.querySelector(".gd-row [aria-label=Steam]")).toBeNull();
});

const retroGame = (over: Partial<GameDetailData> = {}) =>
  withList([ach(1, { origin: "retro", unlockedAt: at(2026, 11, 17) })], {
    name: "Sonic the Hedgehog",
    installed: false,
    sources: ["retro"],
    sourceList: [{ id: 30, kind: "retro", storeId: "1", installDir: null, exePath: null }],
    folder: null,
    platform: "Mega Drive / Genesis",
    ...over,
  });

it("jogo retrô mostra o console e a página no RetroAchievements, sem Jogar nem Steam", async () => {
  show(retroGame());
  await ready();
  expect(within(about()).getByText("Console")).toBeTruthy();
  expect(within(about()).getByText("Mega Drive / Genesis")).toBeTruthy();
  expect(within(about()).getByText("Emulador")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Jogar|Instalar|Steam/ })).toBeNull();
  // com uma origem só, a linha da conquista não repete onde foi pega
  expect(screen.queryByText("Conquista pega no RetroAchievements")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Página no RetroAchievements" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("open_retro_page", { id: 1 }));
});

it("o menu do jogo retrô não oferece identificar nem trocar executável", async () => {
  show(retroGame());
  fireEvent.click(await screen.findByRole("button", { name: "Opções do jogo" }));
  expect(screen.getByText("Trocar capa")).toBeTruthy();
  expect(screen.queryByText("Identificar jogo")).toBeNull();
  expect(screen.queryByText("Trocar executável")).toBeNull();
});

it("duas origens sem loja aparecem uma vez só em Sobre", async () => {
  show(baseGame({ sources: ["emu", "manual"] }));
  await ready();
  expect(within(about()).getAllByText("Sem loja")).toHaveLength(1);
});

it("jogo só retrô sem minutos não mostra horas jogadas", async () => {
  show(retroGame({ minutes: 0 }));
  await ready();
  expect(document.querySelector(".gd-nums")!.textContent).not.toMatch(/jogad/);
  expect(document.querySelector(".gd-nums")!.textContent).toContain("1/1");
});
