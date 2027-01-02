// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, it, expect, vi, afterEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { Home } from "./Home";
import { invoke } from "@tauri-apps/api/core";
import type { GameCard, GameDetail, HomeView } from "../../lib/services/api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => p,
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const nowTs = Math.floor(Date.now() / 1000);
const yesterdayTs = nowTs - 86400;

function makeHero(over: Partial<GameDetail> = {}): GameDetail {
  return {
    id: 1,
    name: "Satisfactory",
    steamAppid: 526870,
    cover: null,
    hero: "https://cdn.cloudflare.steamstatic.com/steam/apps/526870/library_hero.jpg",
    logo: null,
    sources: ["steam"],
    installed: true,
    hidden: false,
    minutes: 13800,
    unlocked: 26,
    total: 44,
    complete: false,
    lastPlayed: yesterdayTs,
    firstPlayed: yesterdayTs - 86400 * 30,
    finished: false,
    rating: null,
    favoriteRank: null,
    platform: null,
    folder: null,
    rarest: null,
    achievements: [],
    sourceList: [],
    epicNotice: false,
    ...over,
  };
}

function makeCard(over: Partial<GameCard> = {}): GameCard {
  return {
    id: 2,
    name: "Hollow Knight",
    steamAppid: 367520,
    cover: null,
    sources: ["steam"],
    installed: true,
    hidden: false,
    minutes: 480,
    unlocked: 17,
    total: 32,
    complete: false,
    lastPlayed: nowTs,
    ...over,
  };
}

type Closed = NonNullable<HomeView["completed"]>[number];
const makeClosed = (n: number, over: Partial<Closed> = {}): Closed[] =>
  Array.from({ length: n }, (_, i) => ({
    ...makeCard({
      id: 100 + i,
      name: "Fechado " + (i + 1),
      minutes: 120,
      unlocked: 100,
      total: 100,
      complete: true,
    }),
    closedAt: nowTs - 2 * 86400,
    ...over,
  }));

function showHome(view: Partial<HomeView>) {
  const payload: HomeView = {
    hero: makeHero(),
    continueList: [],
    completed: [],
    card: {
      name: "iSoft",
      avatar: null,
      yearMinutes: 600,
      achievements: 120,
      complete: 0,
      activity: [],
    },
    recent: [],
    ...view,
  };
  vi.mocked(invoke).mockImplementation(async (command) =>
    command === "home" ? payload : undefined,
  );
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/jogo/:id" element={<p>página do jogo</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const ready = () => screen.findByRole("heading", { level: 1, name: "Satisfactory" });
const center = () => screen.getByRole("heading", { level: 3 }).textContent;
const planet = (name: string) => screen.getByRole("button", { name });
const two = [makeCard(), makeCard({ id: 3, name: "Celeste" })];
const rings = () => screen.getByRole("region", { name: "Órbitas fechadas" });
const caption = () => rings().querySelector(".cr-cap a")?.textContent;
/** Liga o laço de animação; devolve quem roda `n` quadros de 16 ms. */
function animate() {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private notify: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.notify([{ isIntersecting: true }]);
      }
      disconnect() {}
    },
  );
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  return (n: number) =>
    act(() => {
      for (let i = 1; i <= n; i++) frames.splice(0).forEach((frame) => frame(i * 16));
    });
}
const reduceMotion = () =>
  vi.stubGlobal("matchMedia", () => ({ matches: true }) as unknown as MediaQueryList);

describe("Home", () => {
  it("mostra o banner, o sistema e o carrossel, sem as seções antigas", async () => {
    const { container } = showHome({ continueList: [makeCard()], completed: makeClosed(1) });
    await ready();

    expect(screen.getByText("Você jogou ontem, 230 h no total")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver conquistas" }).getAttribute("href")).toBe(
      "/jogo/1",
    );
    expect(container.querySelector(".orbit .core .num")?.textContent).toBe("26/44");
    expect(screen.getByText("26 puxadas")).toBeTruthy();
    expect(screen.getByText("18 ainda orbitando")).toBeTruthy();

    expect(screen.getByRole("heading", { name: "1 jogo em órbita neste mês" })).toBeTruthy();
    expect(planet("Hollow Knight").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("17 de 32, faltam 15")).toBeTruthy();
    expect(screen.getByText("8 h, hoje")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Hollow Knight" }).getAttribute("href")).toBe(
      "/jogo/2",
    );
    expect(rings()).toBeTruthy();

    for (const old of ["Continuar", "Conquistas recentes"])
      expect(screen.queryByRole("heading", { name: old })).toBeNull();
    expect(container.textContent).not.toContain("—");
  });

  it("destaque retrô não tem Jogar nem Instalar, nem lugar vazio no lugar deles", async () => {
    const { container } = showHome({
      hero: makeHero({ sources: ["retro"], installed: false, steamAppid: null, hero: null, minutes: 0 }),
    });
    const link = await screen.findByRole("link", { name: "Ver conquistas" });
    expect(screen.queryByRole("button", { name: /Jogar|Instalar/ })).toBeNull();
    const buttons = container.querySelector(".hero .btns")!;
    expect([...buttons.children]).toEqual([link]);
  });

  it("não mostra o buraco negro quando o último jogo não tem conquistas (total: 0)", async () => {
    const { container } = showHome({
      hero: makeHero({
        name: "Jogo Sem Conquistas",
        unlocked: 0,
        total: 0,
        minutes: 720,
        lastPlayed: null,
      }),
    });

    await screen.findByRole("heading", { name: "Jogo Sem Conquistas" });
    expect(screen.getByText("12 h no total")).toBeTruthy();
    expect(container.querySelector(".orbit")).toBeNull();
    expect(screen.queryByText(/puxadas/)).toBeNull();
    expect(screen.queryByText(/ainda orbitando/)).toBeNull();
  });

  it("orienta a primeira abertura quando não há jogos", async () => {
    showHome({ hero: null });
    expect(
      await screen.findByText("Adicione sua conta Steam ou uma pasta de jogos"),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: /Configurações/ }).getAttribute("href")).toBe(
      "/configuracoes",
    );
    expect(
      screen.getByRole("link", { name: "Adicionar um jogo sem loja" }).getAttribute("href"),
    ).toBe("/biblioteca?adicionar=1");
  });

  it("não mostra o sistema nem o carrossel sem jogos para eles", async () => {
    showHome({});
    await ready();
    expect(screen.queryByRole("heading", { name: /em órbita|Seu sistema/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Órbitas fechadas" })).toBeNull();
  });
});

describe("Home: Seu sistema", () => {
  it("conta no título só os jogos deste mês", async () => {
    const old = makeCard({ id: 3, name: "Celeste", lastPlayed: nowTs - 90 * 86400 });
    showHome({ continueList: [old] });
    await ready();
    expect(screen.getByRole("heading", { name: "Seu sistema" })).toBeTruthy();
  });

  it("usa o plural no título com mais de um jogo", async () => {
    showHome({ continueList: two });
    await ready();
    expect(screen.getByRole("heading", { name: "2 jogos em órbita neste mês" })).toBeTruthy();
  });

  /** O que está no miolo do buraco: a direção e a inicial de cada jogo. */
  const core = () =>
    [...document.querySelectorAll(".hs-core > span")].map(
      (e) => e.className.split(" ")[0] + " " + e.textContent,
    );

  // Sem capa da Steam, o miolo mostra a inicial, que diz qual jogo está lá.
  const bare = ["Hollow Knight", "Celeste", "Doom"].map((name, i) =>
    makeCard({ id: i + 2, name, steamAppid: null }),
  );

  it("mostra no centro o jogo escolhido e, saindo, o anterior", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    showHome({ continueList: bare });
    await ready();
    expect(core()).toEqual(["in H"]);
    now += 1100;
    fireEvent.click(planet("Celeste"));
    expect(core()).toEqual(["out H", "in C"]);
  });

  it("em trocas rápidas, só sai do centro o jogo que terminou de nascer", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    showHome({ continueList: bare });
    await ready();
    now += 1100;
    fireEvent.click(planet("Celeste"));
    now += 100;
    fireEvent.click(planet("Doom"));
    expect(core()).toEqual(["out H", "in D"]);
    now += 100;
    fireEvent.click(planet("Hollow Knight"));
    expect(core()).toEqual(["in H"]);
  });

  it("troca o centro por foco e por clique", async () => {
    showHome({ continueList: two });
    await ready();
    expect(center()).toBe("Hollow Knight");
    fireEvent.click(planet("Celeste"));
    expect(center()).toBe("Celeste");
    expect(planet("Celeste").getAttribute("aria-pressed")).toBe("true");
    expect(planet("Hollow Knight").getAttribute("aria-pressed")).toBe("false");
    fireEvent.focus(planet("Hollow Knight"));
    expect(center()).toBe("Hollow Knight");
  });

  it("só troca depois de o mouse parar 140 ms", async () => {
    showHome({ continueList: two });
    await ready();
    vi.useFakeTimers();
    fireEvent.mouseEnter(planet("Celeste"));
    act(() => void vi.advanceTimersByTime(139));
    expect(center()).toBe("Hollow Knight");
    act(() => void vi.advanceTimersByTime(1));
    expect(center()).toBe("Celeste");

    fireEvent.mouseEnter(planet("Hollow Knight"));
    fireEvent.mouseLeave(planet("Hollow Knight"));
    act(() => void vi.advanceTimersByTime(500));
    expect(center()).toBe("Celeste");
  });

  it("pelo teclado, leva o foco ao botão do jogo escolhido", async () => {
    showHome({
      hero: makeHero({ installed: false, sources: ["emu"] }),
      continueList: [makeCard(), makeCard({ id: 3, name: "Celeste", installed: false })],
    });
    await ready();
    fireEvent.click(planet("Celeste"), { detail: 0 });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Instalar" }));
    // Já selecionado: o foco vai na hora.
    planet("Celeste").focus();
    fireEvent.click(planet("Celeste"), { detail: 0 });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Instalar" }));
  });

  it("pelo teclado, sem botão, leva o foco ao nome; o mouse não move o foco", async () => {
    showHome({
      continueList: [makeCard(), makeCard({ id: 3, name: "Celeste", installed: false, sources: ["gog"] })],
    });
    await ready();
    fireEvent.click(planet("Celeste"), { detail: 1 });
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(planet("Celeste"), { detail: 0 });
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Celeste" }));
  });

  it("não deixa jogar duas vezes depois de trocar de planeta e voltar", async () => {
    showHome({ hero: makeHero({ installed: false, sources: ["emu"] }), continueList: two });
    await ready();
    const payload = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation((command, args) =>
      command === "launch_game" ? new Promise(() => {}) : payload(command, args),
    );
    const play = () => screen.getByRole("button", { name: "Jogar" }) as HTMLButtonElement;
    fireEvent.click(play());
    await vi.waitFor(() => expect(play().disabled).toBe(true));
    fireEvent.click(planet("Celeste"));
    expect(play().disabled).toBe(false);
    fireEvent.click(planet("Hollow Knight"));
    expect(play().disabled).toBe(true);
  });

  it("guarda o erro de cada jogo ao trocar de planeta", async () => {
    showHome({ hero: makeHero({ installed: false, sources: ["emu"] }), continueList: two });
    await ready();
    const payload = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation((command, args) =>
      command === "launch_game" ? Promise.reject("sem exe") : payload(command, args),
    );
    fireEvent.click(screen.getByRole("button", { name: "Jogar" }));
    expect((await screen.findByRole("alert")).textContent).toBe("sem exe");
    fireEvent.click(planet("Celeste"));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(planet("Hollow Knight"));
    expect(screen.getByRole("alert").textContent).toBe("sem exe");
  });

  it("abre o jogo no duplo clique", async () => {
    showHome({ continueList: two });
    await ready();
    fireEvent.doubleClick(planet("Celeste"));
    expect(screen.getByText("página do jogo")).toBeTruthy();
  });

  it("omite horas ou data que faltam, sem vírgula solta", async () => {
    showHome({ continueList: [makeCard({ lastPlayed: null, total: 0, unlocked: 0 })] });
    await ready();
    const info = document.querySelector(".hs-info")!;
    expect([...info.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
      "Sem conquistas",
      "8 h",
    ]);
  });

  it.each([
    [{ installed: true }, "Jogar", "launch_game"],
    [{ installed: false }, "Instalar", "install_game"],
  ])("oferece %o como %s", async (over, label, command) => {
    showHome({ hero: makeHero({ installed: false, sources: ["emu"] }), continueList: [makeCard(over)] });
    await ready();
    fireEvent.click(screen.getByRole("button", { name: label }));
    await vi.waitFor(() =>
      expect(vi.mocked(invoke).mock.calls.map((c) => c[0])).toContain(command),
    );
  });

  it("não oferece botão a jogo não instalado fora da Steam", async () => {
    showHome({
      hero: makeHero({ installed: false, sources: ["emu"] }),
      continueList: [makeCard({ installed: false, sources: ["gog"] })],
    });
    await ready();
    expect(screen.queryByRole("button", { name: /Jogar|Instalar/ })).toBeNull();
  });
});

describe("Home: órbitas fechadas", () => {
  it("usa o singular com um jogo só", async () => {
    showHome({ completed: makeClosed(1) });
    await ready();
    expect(within(rings()).getByText("órbita fechada")).toBeTruthy();
    expect(caption()).toBe("Fechado 1");
    expect(within(rings()).getByText("Fechado há 2 dias, com 100 conquistas em 2 h")).toBeTruthy();
  });

  it("com poucos jogos começa pelo do meio e para nas pontas", async () => {
    reduceMotion();
    showHome({ completed: makeClosed(3, { closedAt: null }) });
    await ready();
    expect(caption()).toBe("Fechado 2");
    expect(within(rings()).getByText("100 conquistas em 2 h")).toBeTruthy();
    const first = within(rings()).getByRole("button", { name: "Fechado 1" });
    fireEvent.keyDown(first, { key: "ArrowRight" });
    fireEvent.keyDown(first, { key: "ArrowRight" });
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(caption()).toBe("Fechado 3");
    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(caption()).toBe("Fechado 2");
  });

  it("mostra um grupo de 20 por vez, com o total real no centro", async () => {
    showHome({ completed: makeClosed(30) });
    await ready();
    const covers = () => within(rings()).getAllByRole("button", { name: /^Fechado/ });
    const centre = () => within(rings()).getByRole("button", { name: /órbitas fechadas/ });
    expect(covers()).toHaveLength(20);
    expect(within(rings()).getByText("30")).toBeTruthy();
    expect(within(rings()).getByText("órbitas fechadas")).toBeTruthy();
    expect(within(rings()).getByText("1 a 20 de 30")).toBeTruthy();

    centre().focus();
    fireEvent.click(centre());
    expect(covers()).toHaveLength(10);
    expect(covers()[0].getAttribute("aria-label")).toBe("Fechado 21");
    expect(caption()).toBe("Fechado 21");
    expect(within(rings()).getByText("21 a 30 de 30")).toBeTruthy();
    expect(document.activeElement).toBe(centre());
    // As setas no centro não mexem nas capas.
    fireEvent.keyDown(centre(), { key: "ArrowRight" });
    expect(caption()).toBe("Fechado 21");
    expect(document.activeElement).toBe(centre());

    expect(within(centre()).getByText("Voltar ao começo")).toBeTruthy();
    fireEvent.click(centre());
    expect(caption()).toBe("Fechado 1");
    expect(within(centre()).getByText("Ver mais 10")).toBeTruthy();
  });

  it("vai direto ao grupo da bolinha", async () => {
    showHome({ completed: makeClosed(67) });
    await ready();
    const dots = within(rings()).getByRole("navigation", { name: "Grupos de órbitas fechadas" });
    fireEvent.click(within(dots).getByRole("button", { name: "De 41 a 60" }));
    expect(caption()).toBe("Fechado 41");
    expect(within(dots).getByText("41 a 60 de 67")).toBeTruthy();
    expect(
      within(dots).getByRole("button", { name: "De 41 a 60" }).getAttribute("aria-current"),
    ).toBe("true");
  });

  it("sem bolinhas quando há grupos demais", async () => {
    showHome({ completed: makeClosed(241) });
    await ready();
    const nav = within(rings()).getByRole("navigation", { name: "Grupos de órbitas fechadas" });
    expect(within(nav).queryAllByRole("button")).toHaveLength(0);
    expect(within(nav).getByText("1 a 20 de 241")).toBeTruthy();
  });

  it("com um grupo só, não há botão no centro nem navegação", async () => {
    showHome({ completed: makeClosed(20) });
    await ready();
    expect(within(rings()).getAllByRole("button")).toHaveLength(20);
    expect(within(rings()).queryByRole("navigation")).toBeNull();
  });

  it("suga o grupo antes de soltar o próximo", async () => {
    const run = animate();
    showHome({ completed: makeClosed(30) });
    await ready();
    fireEvent.click(within(rings()).getByRole("button", { name: /órbitas fechadas/ }));
    expect(within(rings()).getByText("1 a 20 de 30")).toBeTruthy();
    run(120);
    expect(within(rings()).getByText("21 a 30 de 30")).toBeTruthy();
    expect(within(rings()).getAllByRole("button", { name: /^Fechado/ })).toHaveLength(10);
  });

  it("termina o giro pedido pelo clique mesmo com o mouse fora do palco", async () => {
    const run = animate();
    showHome({ completed: makeClosed(9) });
    await ready();
    const stage = rings().querySelector(".cr-stage")!;
    const third = within(rings()).getByRole("button", { name: "Fechado 3" });
    fireEvent.pointerEnter(stage);
    fireEvent.click(third);
    fireEvent.pointerLeave(stage);
    run(150);
    expect(caption()).toBe("Fechado 3");
  });

  it("não solta o arraste quando uma capa perde a captura", async () => {
    reduceMotion();
    showHome({ completed: makeClosed(9) });
    await ready();
    const third = within(rings()).getByRole("button", { name: "Fechado 3" });
    fireEvent.pointerDown(third, { clientX: 500, button: 0, pointerId: 1 });
    fireEvent.lostPointerCapture(third, { pointerId: 1 });
    fireEvent.pointerMove(third, { clientX: 0, pointerId: 1 });
    expect(caption()).toBe("Fechado 3");
  });

  it("traz a capa clicada para a frente, mas não depois de um arraste", async () => {
    reduceMotion();
    showHome({ completed: makeClosed(9) });
    await ready();
    const third = within(rings()).getByRole("button", { name: "Fechado 3" });
    expect(caption()).toBe("Fechado 1");

    fireEvent.pointerDown(third, { clientX: 100, button: 0, pointerId: 1 });
    fireEvent.pointerMove(third, { clientX: 108, pointerId: 1 });
    fireEvent.pointerUp(third, { pointerId: 1 });
    const before = caption();
    fireEvent.click(third);
    expect(caption()).toBe(before);

    fireEvent.pointerDown(third, { clientX: 100, button: 0, pointerId: 1 });
    fireEvent.pointerUp(third, { pointerId: 1 });
    fireEvent.click(third);
    expect(caption()).toBe("Fechado 3");
  });
});
