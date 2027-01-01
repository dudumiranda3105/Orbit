// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AchievementView, GameCard, StatsView } from "../../lib/services/api";
import { ProfileStats } from "./ProfileStats";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("./Vortex", () => ({ Vortex: () => <div data-testid="vortex" /> }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const game = (id: number, name: string): GameCard => ({
  id,
  name,
  cover: `cover-${id}.jpg`,
  sources: ["steam"],
  installed: true,
  hidden: false,
  minutes: 600,
  unlocked: 1,
  total: 10,
  complete: false,
  lastPlayed: null,
});
const stats = (over: Partial<StatsView> = {}): StatsView => ({
  minutes: 1200,
  games: 2,
  achievements: 0,
  complete: 0,
  avgCompletion: 28.4,
  activityYear: [{ date: `${new Date().getFullYear()}-01-01`, minutes: 0, unlocks: 0, level: 0 }],
  mostPlayed: [],
  rarest: [],
  bySource: [],
  ...over,
});

function setup(data: { stats?: StatsView; timeline?: AchievementView[]; games?: GameCard[] } = {}) {
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "get_stats") return data.stats ?? stats();
    if (command === "unlock_timeline") return data.timeline ?? [];
    if (command === "list_games") return data.games ?? [];
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ProfileStats />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

const unlock = (id: number, over: Partial<AchievementView> = {}) =>
  ({
    id,
    gameId: id,
    gameName: "Jogo " + id,
    name: "Conquista " + id,
    icon: null,
    globalPct: id,
    origin: "steam",
    unlockedAt: new Date(new Date().getFullYear(), 0, 1, 22).getTime() / 1000,
    ...over,
  }) as AchievementView;

const played = [
  { game: game(1, "Satisfactory"), minutes: 900, hero: null },
  { game: game(2, "Hollow Knight"), minutes: 300, hero: "hero-2.jpg" },
];

describe("ProfileStats", () => {
  it("mostra que está carregando", () => {
    vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProfileStats />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Carregando estatísticas…")).toBeTruthy();
  });

  it("deixa tentar de novo depois de um erro", async () => {
    vi.mocked(invoke).mockRejectedValue("banco travado");
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ProfileStats />
      </QueryClientProvider>,
    );
    expect((await screen.findByRole("alert")).textContent).toContain("banco travado");
    const calls = vi.mocked(invoke).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(vi.mocked(invoke).mock.calls.length).toBeGreaterThan(calls);
  });

  it("mostra frases de vazio sem quebrar", async () => {
    const view = setup();
    expect(await screen.findByText(/Nada registrado neste ano/)).toBeTruthy();
    expect(screen.getByText(/Seus jogos mais jogados aparecem aqui/)).toBeTruthy();
    expect(screen.getByText(/Suas conquistas ainda não têm horário/)).toBeTruthy();
    expect(screen.getByText(/Seus jogos com conquistas aparecem aqui/)).toBeTruthy();
    expect(screen.getByText(/Suas conquistas mais raras aparecem aqui/)).toBeTruthy();
    expect(view.getByTestId("vortex")).toBeTruthy();
  });

  it("troca o jogo do planeta pela lua", async () => {
    setup({ stats: stats({ mostPlayed: played }) });
    const link = await screen.findByRole("link", { name: "Satisfactory" });
    expect(link.getAttribute("href")).toBe("/jogo/1");
    expect(screen.getByText("75% de todo o seu tempo jogado")).toBeTruthy();

    const moon = screen.getByRole("button", { name: "Hollow Knight, 5 h" });
    fireEvent.click(moon);
    expect(moon.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("link", { name: "Hollow Knight" }).getAttribute("href")).toBe("/jogo/2");
  });

  it("põe a única lua no centro", async () => {
    setup({ stats: stats({ mostPlayed: played.slice(0, 1) }) });
    const moon = await screen.findByRole("button", { name: "Satisfactory, 15 h" });
    expect(moon.style.left).toBe("614px");
    expect(moon.style.top).not.toContain("NaN");
  });

  it("deixa o teclado chegar ao link do jogo escolhido", async () => {
    setup({ stats: stats({ mostPlayed: played }) });
    const first = await screen.findByRole("button", { name: "Satisfactory, 15 h" });
    const second = screen.getByRole("button", { name: "Hollow Knight, 5 h" });
    // as luas são um ponto só de Tab, logo depois do link
    expect([first.tabIndex, second.tabIndex]).toEqual([0, -1]);

    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(second);
    expect([first.tabIndex, second.tabIndex]).toEqual([-1, 0]);
    const link = screen.getByRole("link", { name: "Hollow Knight" });
    expect(link.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.keyDown(second, { key: "Home" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "End" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(first);
  });

  it("revela os mais jogados que só chegam depois", async () => {
    const data = { stats: stats() };
    const view = setup(data);
    await screen.findByText(/Seus jogos mais jogados aparecem aqui/);
    data.stats = stats({ mostPlayed: played });
    await view.client.invalidateQueries({ queryKey: ["stats"] });
    const moon = await screen.findByRole("button", { name: "Satisfactory, 15 h" });
    expect(moon.closest("[data-reveal]")!.hasAttribute("data-lit")).toBe(true);
  });

  it("diz a base dos jogos, anuncia a hora e lista emulador entre as raras", async () => {
    const date = `${new Date().getFullYear()}-01-01`;
    setup({
      stats: stats({ activityYear: [{ date, minutes: 5, unlocks: 2, level: 1 }], avgCompletion: 0.2 }),
      timeline: [unlock(1, { origin: "emu" }), unlock(2)],
      games: [game(1, "Satisfactory")],
    });
    expect(await screen.findByText("com conquistas em 2 jogos")).toBeTruthy();
    expect(screen.getByText("Conquista 1")).toBeTruthy();
    expect(screen.getByText("Conquista 2")).toBeTruthy();
    expect(screen.queryByText(/Em média/)).toBeNull();

    const chart = screen.getByRole("group", { name: /Pico às 22h/ });
    expect(screen.queryByText("22h, 2 conquistas")).toBeNull();
    fireEvent.keyDown(chart, { key: "ArrowRight" });
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(screen.getByText("22h, 2 conquistas").getAttribute("aria-live")).toBe("polite");
  });
});
