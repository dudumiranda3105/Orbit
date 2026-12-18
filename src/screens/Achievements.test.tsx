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
import { Achievements } from "./Achievements";
import type { AchievementView, StatsView } from "../lib/api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => p,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it("agrupa conquistas por dia, filtra por origem e exibe resumo lateral e mais raras", async () => {
  const now = new Date(2026, 11, 17, 15, 0, 0);
  vi.setSystemTime(now);
  const yesterday = new Date(2026, 11, 16, 14, 0, 0).getTime() / 1000;
  const tuesday = new Date(2026, 11, 15, 11, 0, 0).getTime() / 1000;

  const allUnlocks: AchievementView[] = [
    {
      id: 1,
      gameId: 526870,
      gameName: "Satisfactory",
      apiName: "a1",
      name: "Mediocre pioneering",
      description: "Desc 1",
      icon: null,
      iconGray: null,
      globalPct: 45.2,
      unlockedAt: yesterday,
      origin: "steam",
    },
    {
      id: 2,
      gameId: 367520,
      gameName: "Hollow Knight",
      apiName: "a2",
      name: "Masked",
      description: "Desc 2",
      icon: null,
      iconGray: null,
      globalPct: 18.0,
      unlockedAt: yesterday - 600,
      origin: "steam",
    },
    {
      id: 3,
      gameId: 7940,
      gameName: "Call of Duty 4",
      apiName: "a3",
      name: "Mile High Club",
      description: "Desc 3",
      icon: null,
      iconGray: null,
      globalPct: null,
      unlockedAt: tuesday,
      origin: "emu",
    },
    {
      id: 4,
      gameId: 292030,
      gameName: "The Witcher 3",
      apiName: "a4",
      name: "Something More",
      description: "Desc 4",
      icon: null,
      iconGray: null,
      globalPct: 12.4,
      unlockedAt: tuesday - 1200,
      origin: "gog",
    },
  ];

  const stats: StatsView = {
    minutes: 10000,
    games: 50,
    achievements: 3412,
    complete: 27,
    avgCompletion: 71,
    activityYear: [],
    mostPlayed: [],
    rarest: Array.from({ length: 6 }, (_, i) => ({
      id: 100 + i,
      gameId: 526870,
      gameName: "Satisfactory",
      apiName: "r" + i,
      name: "Rara " + (i + 1),
      description: "",
      icon: null,
      iconGray: null,
      globalPct: 1.5 + i,
      unlockedAt: yesterday,
      origin: "steam",
    })),
    bySource: [],
  };

  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "unlock_timeline") {
      const origin = (args as { origin?: string } | undefined)?.origin;
      return origin ? allUnlocks.filter((u) => u.origin === origin) : allUnlocks;
    }
    if (cmd === "get_stats") return stats;
    return undefined;
  });

  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Achievements />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  await screen.findByText("Ontem");
  expect(screen.getByText("Terça, 15 de dezembro")).toBeTruthy();
  expect(screen.getByText("3.412 desbloqueadas")).toBeTruthy();
  expect(screen.getByText("este mês")).toBeTruthy();
  expect(screen.getByText("raras")).toBeTruthy();
  expect(screen.getByText("jogos 100%")).toBeTruthy();
  expect(screen.getByText("27")).toBeTruthy();

  // Mostra apenas as 5 mais raras na coluna lateral
  expect(screen.getByText("Rara 1")).toBeTruthy();
  expect(screen.getByText("Rara 5")).toBeTruthy();
  expect(screen.queryByText("Rara 6")).toBeNull();

  for (const [label, origin] of [
    ["Steam", "steam"],
    ["GOG", "gog"],
    ["Emulador", "emu"],
    ["Todas", undefined],
  ] as const) {
    fireEvent.click(screen.getByText(label));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("unlock_timeline", { origin }),
    );
  }
});
