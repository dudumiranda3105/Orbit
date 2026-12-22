// @vitest-environment jsdom
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, afterEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { Home } from "./Home";
import { invoke } from "@tauri-apps/api/core";
import type { AchievementView, GameCard, GameDetail, HomeView } from "../lib/api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => p,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const yesterdayTs = Math.floor(Date.now() / 1000) - 86400;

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
    minutes: 5520,
    unlocked: 57,
    total: 63,
    complete: false,
    lastPlayed: yesterdayTs,
    ...over,
  };
}

function showHome(view: Partial<HomeView>) {
  const payload: HomeView = {
    hero: null,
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
  vi.mocked(invoke).mockResolvedValue(payload);
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Home", () => {
  it("renderiza Home completa com buraco negro, Continuar, Órbitas fechadas e Conquistas recentes", async () => {
    const completedGame = makeCard({
      id: 3,
      name: "Dark Souls III",
      steamAppid: 374320,
      minutes: 9840,
      unlocked: 43,
      total: 43,
      complete: true,
    });
    const recent: AchievementView[] = [
      {
        id: 101,
        gameId: 2,
        gameName: "Hollow Knight",
        apiName: "MASKED",
        name: "Masked",
        description: "Descobriu todos os fragmentos",
        icon: "https://example.invalid/masked.jpg",
        iconGray: null,
        globalPct: 9.7,
        unlockedAt: yesterdayTs,
        origin: "steam",
      },
      {
        id: 102,
        gameId: 4,
        gameName: "Jogo Emulado",
        apiName: "EMU_1",
        name: "Sem Estatística",
        description: "Conquista local",
        icon: null,
        iconGray: null,
        globalPct: null,
        unlockedAt: yesterdayTs,
        origin: "emu",
      },
    ];

    const { container } = showHome({
      hero: makeHero(),
      continueList: [makeCard()],
      completed: [completedGame],
      recent,
    });

    await screen.findByRole("heading", { name: "Satisfactory" });

    // Frase de contexto e ações do banner
    expect(screen.getByText("Você jogou ontem, 230 h no total")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Jogar" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ver conquistas" }).getAttribute("href"),
    ).toBe("/jogo/1");

    // Buraco negro: 26/44, 26 puxadas, 18 ainda orbitando
    expect(container.querySelector(".orbit .core .num")?.textContent).toBe(
      "26/44",
    );
    expect(screen.getByText("26 puxadas")).toBeTruthy();
    expect(screen.getByText("18 ainda orbitando")).toBeTruthy();

    // Seção Continuar
    expect(screen.getByRole("heading", { name: "Continuar" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ver biblioteca" }).getAttribute("href"),
    ).toBe("/biblioteca");
    expect(screen.getAllByText("Hollow Knight").length).toBeGreaterThanOrEqual(
      1,
    );

    // Seção Órbitas fechadas com HorizonRim
    expect(
      screen.getByRole("heading", { name: "Órbitas fechadas" }),
    ).toBeTruthy();
    expect(container.querySelector(".closed .horizon-rim")).toBeTruthy();
    expect(screen.getByText("Dark Souls III")).toBeTruthy();
    expect(screen.getByText("43 de 43, 164 h")).toBeTruthy();

    // Seção Conquistas recentes: com % rara e sem % (apenas data, sem travessão)
    expect(
      screen.getByRole("heading", { name: "Conquistas recentes" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ver todas" }).getAttribute("href"),
    ).toBe("/conquistas");
    expect(screen.getByText("Masked")).toBeTruthy();
    const rarePct = screen.getByText("9,7% dos jogadores");
    expect(rarePct.classList.contains("rare")).toBe(true);

    expect(screen.getByText("Sem Estatística")).toBeTruthy();
    const recentItems = container.querySelectorAll(".recent-list .it");
    expect(recentItems).toHaveLength(2);
    const secondRight = recentItems[1].querySelector(".r");
    expect(secondRight?.textContent).toBe("ontem");
    expect(secondRight?.querySelectorAll("span")).toHaveLength(1);
    expect(container.textContent).not.toContain("—");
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

  it("não mostra a seção Órbitas fechadas quando nenhum jogo está 100%", async () => {
    showHome({
      hero: makeHero(),
      continueList: [makeCard({ complete: false })],
      completed: [],
      recent: [],
    });

    await screen.findByRole("heading", { name: "Satisfactory" });
    expect(screen.queryByText("Órbitas fechadas")).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Conquistas recentes" }),
    ).toBeTruthy();
  });

  it("orienta a primeira abertura quando não há jogos", async () => {
    showHome({ hero: null });
    expect(
      await screen.findByText("Adicione sua conta Steam ou uma pasta de jogos"),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Configurações/ }).getAttribute("href"),
    ).toBe("/configuracoes");
    expect(
      screen
        .getByRole("link", { name: "Adicionar um jogo sem loja" })
        .getAttribute("href"),
    ).toBe("/biblioteca?adicionar=1");
  });
});
