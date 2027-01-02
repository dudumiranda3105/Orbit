// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, within, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { Achievements } from "./Achievements";
import type { AchievementView, AchievementsOverview, NearGame, OverviewGame } from "../../lib/services/api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => p,
}));

const ts = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime() / 1000;

beforeEach(() => {
  vi.setSystemTime(new Date(2026, 11, 17, 15));
  // jsdom não tem canvas nem WebGL
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

let nextId = 1;
function unlock(over: Partial<AchievementView> = {}): AchievementView {
  const id = nextId++;
  return {
    id,
    gameId: 1,
    gameName: "Hollow Knight",
    apiName: "a" + id,
    name: "Conquista " + id,
    description: "Descrição " + id,
    icon: null,
    iconGray: null,
    globalPct: 50,
    unlockedAt: ts(2026, 12, 16),
    origin: "steam",
    ...over,
  };
}
const game = (id: number, name: string, over: Partial<OverviewGame> = {}): OverviewGame => ({
  id,
  name,
  steamAppid: null,
  cover: null,
  hero: null,
  total: 20,
  unlocked: 10,
  closedAt: null,
  ...over,
});
function near(gameId: number, name: string, over: Partial<NearGame> = {}): NearGame {
  return {
    gameId,
    installed: true,
    steam: true,
    next: [{ id: gameId * 100, name, description: "", icon: null, globalPct: 7 }],
    ...over,
  };
}
const overview: AchievementsOverview = {
  games: [game(1, "Hollow Knight"), game(2, "Celeste", { unlocked: 18 })],
  near: [near(2, "Morango dourado")],
  play: [],
};

function mount(list: AchievementView[], view: AchievementsOverview = overview) {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "unlock_timeline" ? list : cmd === "achievements_overview" ? view : undefined,
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Achievements />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const title = (name: string) => screen.findByRole("heading", { level: 1, name });
const diary = () => screen.getByRole("region", { name: "Diário" });

it("mostra o título, a linha de apoio e a coluna lateral", async () => {
  const closedAt = ts(2026, 12, 10);
  mount(
    [
      unlock({ globalPct: 12, name: "Rara do cavaleiro" }),
      unlock(),
      unlock({ gameId: 2, gameName: "Celeste", globalPct: 3, unlockedAt: closedAt }),
      unlock({ unlockedAt: ts(2025, 5, 5) }),
    ],
    {
      games: [overview.games[0], game(2, "Celeste", { total: 1, unlocked: 1, closedAt })],
      near: [near(1, "Alma vazia")],
      play: [],
    },
  );
  await title("3 conquistas nos últimos 4 meses");
  expect(
    screen.getByText("1 órbita fechada e 2 raras. No total, são 4 desde 2025."),
  ).toBeTruthy();
  const side = screen.getByRole("region", { name: "Falta pouco" });
  expect(within(side).getByRole("button", { name: "Hollow Knight, faltam 10 conquistas" })).toBeTruthy();
  expect(within(side).getByRole("link", { name: "Ver jogo" }).getAttribute("href")).toBe("/jogo/1");
  expect(screen.getByRole("heading", { name: "Suas mais raras" })).toBeTruthy();
  expect(screen.getByRole("link", { name: /Rara do cavaleiro/ }).getAttribute("href")).toBe("/jogo/1");
  expect(screen.getByRole("img", { name: /dos últimos 4 meses/ })).toBeTruthy();
  expect(within(diary()).getByText("ontem")).toBeTruthy();
  expect(within(diary()).getByText("Órbita fechada")).toBeTruthy();
});

it("mostra o que falta e some com as seções vazias", async () => {
  mount([unlock({ globalPct: null })], {
    games: [game(1, "Hollow Knight", { total: 2, unlocked: 1 })],
    near: [near(1, "Alma vazia")],
    play: [],
  });
  await title("1 conquista em 2026");
  expect(screen.getByRole("button", { name: "Hollow Knight, falta 1 conquista" })).toBeTruthy();
  expect(screen.getByText("Alma vazia")).toBeTruthy();
  expect(screen.getByText("7,0% dos jogadores têm")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Suas mais raras" })).toBeNull();
  expect(screen.getByText("No total, é 1 desde 2026.")).toBeTruthy();
});

it("troca de ano e volta aos 8 dias", async () => {
  const days = Array.from({ length: 10 }, (_, i) => unlock({ unlockedAt: ts(2026, 3, i + 1) }));
  mount([...days, unlock({ unlockedAt: ts(2021, 5, 5) })]);
  await title("10 conquistas em 2026");
  const current = screen.getByRole("button", { name: "2026, 10 conquistas" });
  expect(current.getAttribute("aria-pressed")).toBe("true");
  expect(within(diary()).getAllByRole("article")).toHaveLength(8);
  fireEvent.click(screen.getByRole("button", { name: "Ver dias anteriores" }));
  expect(within(diary()).getAllByRole("article")).toHaveLength(10);
  expect(screen.queryByRole("button", { name: "Ver dias anteriores" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "2021, 1 conquista" }));
  await title("1 conquista em 2021");
  expect(within(diary()).getAllByRole("article")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "2026, 10 conquistas" }));
  expect(within(diary()).getAllByRole("article")).toHaveLength(8);
});

it("não mostra a fileira de anos com um ano só", async () => {
  mount([unlock()]);
  await title("1 conquista em 2026");
  expect(screen.queryByRole("group", { name: "Período" })).toBeNull();
});

it("só oferece o filtro de origem quando há Steam e Emulador", async () => {
  mount([unlock(), unlock({ origin: "gog" })]);
  await title("2 conquistas em 2026");
  expect(screen.queryByRole("button", { name: /Emulador/ })).toBeNull();
});

it("filtra por origem", async () => {
  mount([unlock(), unlock(), unlock({ origin: "emu", gameId: 2, gameName: "Celeste" })]);
  await title("3 conquistas em 2026");
  expect(screen.queryByRole("button", { name: /Emulador/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Sem loja/ }));
  await title("1 conquista em 2026");
  expect(within(diary()).queryByText("Hollow Knight")).toBeNull();
  expect(within(diary()).getByText("Celeste")).toBeTruthy();
});

it("abre o jogo no diário", async () => {
  mount([
    unlock({ description: "", globalPct: 4 }),
    unlock({ name: "Comum", globalPct: 70 }),
  ]);
  await title("2 conquistas em 2026");
  const row = within(diary()).getByRole("button", { name: /Hollow Knight/ });
  expect(row.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("link", { name: "Abrir Hollow Knight" })).toBeNull();
  fireEvent.click(row);
  expect(row.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("link", { name: "Abrir Hollow Knight" }).getAttribute("href")).toBe("/jogo/1");
  expect(screen.getByText("Conquista secreta")).toBeTruthy();
  expect(within(diary()).getAllByRole("listitem")).toHaveLength(2);
});

it("mostra 12 na lista aberta até pedir todas", async () => {
  mount(Array.from({ length: 14 }, () => unlock()));
  await title("14 conquistas em 2026");
  fireEvent.click(within(diary()).getByRole("button", { name: /Hollow Knight/ }));
  expect(within(diary()).getAllByRole("listitem")).toHaveLength(12);
  fireEvent.click(screen.getByRole("button", { name: "Ver todas as 14" }));
  expect(within(diary()).getAllByRole("listitem")).toHaveLength(14);
});

it("limita os ícones da linha e conta o resto", async () => {
  mount([
    ...Array.from({ length: 8 }, () => unlock()),
    ...Array.from({ length: 16 }, () => unlock({ gameId: 2, gameName: "Celeste" })),
  ]);
  await title("24 conquistas em 2026");
  // linha comum mostra 6
  const small = within(diary()).getByRole("button", { name: /Hollow Knight/ });
  expect(within(small).getByText("+2").parentElement?.children).toHaveLength(7);
  // o card grande (10 ou mais) mostra 14
  const big = within(diary()).getByRole("button", { name: /Celeste/ });
  expect(within(big).getByText("+2").parentElement?.children).toHaveLength(15);
});

it("conquista sem data entra no total e fica fora do céu e do diário", async () => {
  mount([unlock(), unlock({ unlockedAt: null }), unlock({ unlockedAt: 0 })]);
  await title("1 conquista em 2026");
  expect(screen.getByText("No total, são 3 desde 2026.")).toBeTruthy();
  expect(within(diary()).getAllByRole("article")).toHaveLength(1);
});

it("estado vazio não tem canvas", async () => {
  const { container } = mount([], { games: [], near: [], play: [] });
  await screen.findByRole("heading", { name: "Nenhuma conquista ainda" });
  expect(container.querySelector("canvas")).toBeNull();
});

it("mostra o erro e tenta de novo", async () => {
  vi.mocked(invoke).mockRejectedValue("banco fechado");
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Achievements />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("banco fechado");
  vi.mocked(invoke).mockClear();
  await act(async () => {
    fireEvent.click(within(alert).getByRole("button", { name: "Tentar de novo" }));
  });
  expect(invoke).toHaveBeenCalledWith("unlock_timeline", { origin: undefined });
  expect(invoke).toHaveBeenCalledWith("achievements_overview");
});

it("com movimento reduzido desenha parado, sem laço", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
  }));
  // diz que tudo está na tela: só o movimento reduzido segura o laço
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private report: (entries: { isIntersecting: boolean; target: Element }[]) => void) {}
      observe(target: Element) {
        this.report([{ isIntersecting: true, target }]);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const frame = vi.spyOn(window, "requestAnimationFrame");
  mount([unlock(), unlock({ unlockedAt: ts(2025, 1, 1) })]);
  await title("1 conquista nos últimos 4 meses");
  expect(document.querySelector("h1 [aria-hidden]")?.textContent).toBe("1");
  expect(frame).not.toHaveBeenCalled();
});

const withRecent = [
  unlock({ unlockedAt: ts(2026, 12, 16) }),
  unlock({ unlockedAt: ts(2026, 2, 1) }),
  unlock({ unlockedAt: ts(2025, 5, 5) }),
];
const played: AchievementsOverview = {
  games: [...overview.games, game(3, "Só jogado", { total: 0, unlocked: 0 })],
  near: [],
  play: [
    { day: "2026-12-16", gameId: 1, minutes: 51 },
    { day: "2026-12-15", gameId: 3, minutes: 60 },
  ],
};

it("começa nos últimos 4 meses e troca para o ano e de volta", async () => {
  mount(withRecent, played);
  await title("1 conquista nos últimos 4 meses");
  const recent = screen.getByRole("button", { name: "Últimos 4 meses, 1 conquista" });
  expect(recent.getAttribute("data-year")).toBe("0");
  expect(recent.getAttribute("aria-pressed")).toBe("true");
  expect(recent.textContent).toContain("4 meses");
  expect(screen.getByRole("img").getAttribute("aria-label")).not.toContain("Céu de 0");
  fireEvent.click(screen.getByRole("button", { name: "2026, 2 conquistas" }));
  await title("2 conquistas em 2026");
  fireEvent.click(screen.getByRole("button", { name: "Últimos 4 meses, 1 conquista" }));
  await title("1 conquista nos últimos 4 meses");
});

it("mostra o tempo no diário e o que foi só jogado, sem expandir", async () => {
  mount(withRecent, played);
  await title("1 conquista nos últimos 4 meses");
  expect(within(diary()).getByText("1 conquista em 51 min")).toBeTruthy();
  const row = within(diary()).getByRole("link", { name: /Só jogado/ });
  expect(row.getAttribute("href")).toBe("/jogo/3");
  expect(row.textContent).toContain("1 h de jogo");
  expect(row.hasAttribute("aria-expanded")).toBe(false);
  expect(within(diary()).getAllByRole("article")).toHaveLength(2);
});

it("com filtro de origem, não mostra tempo nem o que foi só jogado", async () => {
  mount([...withRecent, unlock({ origin: "emu", gameId: 2, gameName: "Celeste" })], played);
  await title("2 conquistas nos últimos 4 meses");
  fireEvent.click(screen.getByRole("button", { name: /Steam/ }));
  await title("1 conquista nos últimos 4 meses");
  expect(within(diary()).queryByText("Só jogado")).toBeNull();
  expect(within(diary()).queryByText(/51 min/)).toBeNull();
});

describe("Falta pouco", () => {
  const two: AchievementsOverview = {
    ...overview,
    games: [game(1, "Hollow Knight"), game(2, "Celeste", { unlocked: 18, hero: "h.jpg", cover: "c.jpg" })],
    near: [near(2, "Morango"), near(1, "Alma", { installed: false })],
  };
  const row = (name: RegExp) => screen.getByRole("button", { name });
  const panel = (button: HTMLElement) => button.parentElement!.querySelector(".as-f-more")!;

  it("abre a primeira linha, troca no clique, no foco e depois de 70 ms de mouse", async () => {
    mount([unlock()], two);
    await title("1 conquista em 2026");
    const celeste = row(/Celeste/);
    const hollow = row(/Hollow Knight, faltam/);
    expect(celeste.getAttribute("aria-expanded")).toBe("true");
    expect(panel(hollow).hasAttribute("inert")).toBe(true);
    fireEvent.click(hollow);
    expect(hollow.getAttribute("aria-expanded")).toBe("true");
    expect(celeste.getAttribute("aria-expanded")).toBe("false");

    vi.spyOn(celeste, "matches").mockReturnValue(true);
    fireEvent.focus(celeste);
    expect(celeste.getAttribute("aria-expanded")).toBe("true");

    vi.useFakeTimers();
    fireEvent.mouseMove(hollow.parentElement!);
    act(() => void vi.advanceTimersByTime(69));
    expect(hollow.getAttribute("aria-expanded")).toBe("false");
    act(() => void vi.advanceTimersByTime(1));
    expect(hollow.getAttribute("aria-expanded")).toBe("true");
    // sair da lista antes dos 70 ms não troca
    fireEvent.mouseMove(celeste.parentElement!);
    fireEvent.mouseLeave(celeste.closest(".as-f-list")!);
    act(() => void vi.advanceTimersByTime(100));
    expect(hollow.getAttribute("aria-expanded")).toBe("true");
  });

  it("joga ou instala o jogo da linha", async () => {
    mount([unlock()], two);
    await title("1 conquista em 2026");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Jogar" })));
    expect(invoke).toHaveBeenCalledWith("launch_game", { id: 2 });
    fireEvent.click(row(/Hollow Knight, faltam/));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Instalar" })));
    expect(invoke).toHaveBeenCalledWith("install_game", { id: 1 });
  });

  it("sem instalar possível, fica só o link", async () => {
    mount([unlock()], { ...two, near: [near(1, "Alma", { installed: false, steam: false })] });
    await title("1 conquista em 2026");
    expect(screen.queryByRole("button", { name: /Jogar|Instalar/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Ver jogo" })).toBeTruthy();
  });

  it("usa o hero, depois a capa, depois só o fundo", async () => {
    mount([unlock()], two);
    await title("1 conquista em 2026");
    const art = () => row(/Celeste/).parentElement!.querySelector(".as-f-art img");
    expect(art()!.getAttribute("src")).toBe("h.jpg");
    fireEvent.error(art()!);
    expect(art()!.getAttribute("src")).toBe("c.jpg");
    fireEvent.error(art()!);
    expect(art()).toBeNull();
  });
});

describe("Anti-spoiler em Falta pouco", () => {
  const KEY = "orbit.achievements.hideSpoilers";
  afterEach(() => localStorage.clear());
  const view: AchievementsOverview = {
    ...overview,
    near: [
      near(2, "Secreta", {
        next: [
          { id: 1, name: "Com tudo", description: "Mata o chefe", icon: null, globalPct: 7 },
          { id: 2, name: "Sem porcentagem", description: "Acha o segredo", icon: null, globalPct: null },
          { id: 3, name: "Sem nada", description: "", icon: null, globalPct: null },
        ],
      }),
    ],
  };
  const texts = () =>
    [...document.querySelectorAll(".as-f-in li")].map((li) => [
      li.querySelector("b")!.textContent,
      li.querySelector("small")?.textContent ?? null,
    ]);

  it("desligado mostra as descrições", async () => {
    mount([unlock()], view);
    await title("1 conquista em 2026");
    expect(texts()).toEqual([
      ["Com tudo", "Mata o chefe"],
      ["Sem porcentagem", "Acha o segredo"],
      ["Sem nada", null],
    ]);
  });

  it("ligado esconde as descrições e mantém o nome", async () => {
    localStorage.setItem(KEY, "1");
    mount([unlock()], view);
    await title("1 conquista em 2026");
    expect(texts()).toEqual([
      ["Com tudo", "7,0% dos jogadores têm"],
      ["Sem porcentagem", "Descrição oculta"],
      ["Sem nada", null],
    ]);
  });
});

describe("virada do dia com o app aberto", () => {
  // 18/08 é o primeiro dia dos 4 meses em 17/12 e fica de fora no dia seguinte.
  const list = () => [
    unlock({ unlockedAt: ts(2026, 8, 18) }),
    unlock({ unlockedAt: ts(2026, 12, 16) }),
    unlock({ unlockedAt: ts(2025, 5, 5) }),
  ];
  const nextDay = async () => {
    await title("1 conquista nos últimos 4 meses");
    expect(within(diary()).getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("1 conquista,");
  };

  it("recalcula quando a janela volta ao foco", async () => {
    mount(list());
    await title("2 conquistas nos últimos 4 meses");
    vi.setSystemTime(new Date(2026, 11, 18, 9));
    act(() => void window.dispatchEvent(new Event("focus")));
    await nextDay();
  });

  it("recalcula à meia-noite, sem precisar de foco", async () => {
    vi.setSystemTime(new Date(2026, 11, 17, 23, 59, 59, 900));
    mount(list());
    await title("2 conquistas nos últimos 4 meses");
    vi.setSystemTime(new Date(2026, 11, 18, 0, 0, 1));
    await nextDay();
  });
});

it("o clique no céu leva ao dia certo, mesmo com dias só jogados no meio", async () => {
  const played = Array.from({ length: 10 }, (_, i) => ({
    day: `2026-12-${String(i + 6).padStart(2, "0")}`,
    gameId: 1,
    minutes: 30,
  }));
  mount(
    [unlock({ unlockedAt: ts(2026, 12, 1) }), unlock({ unlockedAt: ts(2026, 12, 3) })],
    { ...overview, play: played },
  );
  await title("2 conquistas em 2026");
  expect(diary().querySelector('[data-day="2026-12-01"]')).toBeNull();
  // jsdom não mede nada: o céu usa a largura de 1228 px e fica em (0, 0)
  const k = 1228 / 1600;
  const side = 40 / k;
  const x = side + (334 / 364) * (1600 - side * 2);
  const sky = document.querySelector(".as-sky")!;
  fireEvent(
    sky,
    new MouseEvent("pointermove", { bubbles: true, clientX: x * k, clientY: 420 * k }),
  );
  fireEvent.click(sky);
  const day = diary().querySelector<HTMLElement>('[data-day="2026-12-01"]')!;
  expect(within(day).getByRole("button").getAttribute("aria-expanded")).toBe("true");
});

it("Falta pouco não mostra a descrição de conquista secreta", async () => {
  mount([unlock()], {
    ...overview,
    near: [
      near(2, "Secreta", {
        next: [
          { id: 1, name: "Escondida", description: "O fim", icon: null, globalPct: 7, hidden: true },
        ],
      }),
    ],
  });
  await title("1 conquista em 2026");
  expect(document.querySelector(".as-f-in li small")!.textContent).toBe("Conquista secreta");
  expect(document.body.innerHTML).not.toContain("O fim");
});

it("separa o retrô na aba Emulador, mesmo sem Steam", async () => {
  mount([unlock({ origin: "emu" }), unlock({ origin: "retro", gameId: 2, gameName: "Celeste" })]);
  await title("2 conquistas em 2026");
  expect(screen.queryByRole("button", { name: /Steam/ })).toBeNull();
  expect(screen.getByRole("button", { name: /Sem loja/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Emulador/ }));
  await title("1 conquista em 2026");
  expect(within(diary()).getByText("Celeste")).toBeTruthy();
  expect(within(diary()).queryByText("Hollow Knight")).toBeNull();
});
