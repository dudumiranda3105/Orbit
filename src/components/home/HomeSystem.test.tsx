// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GameCard } from "../../lib/services/api";
import { HomeSystem } from "./HomeSystem";

const calls = vi.hoisted((): string[] => []);
vi.mock("./systemSky", async (original) => ({
  ...(await original<typeof import("./systemSky")>()),
  createSystemBrush: () => ({}),
  showGame: (_: unknown, { game }: { game: GameCard }) => calls.push("mostra " + game.id),
  drawSystemSky: () => calls.push("pinta"),
}));

afterEach(cleanup);

const games = [1, 2].map(
  (id): GameCard => ({
    id,
    name: "Jogo " + id,
    cover: null,
    sources: ["steam"],
    installed: true,
    hidden: false,
    minutes: 600,
    unlocked: 1,
    total: 10,
    complete: false,
    lastPlayed: Math.floor(Date.now() / 1000),
  }),
);

describe("HomeSystem", () => {
  it("só pinta depois de o céu já ser o do jogo novo", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <HomeSystem games={games} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    calls.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Jogo 2" }));
    expect(calls[0]).toBe("mostra 2");
    expect(calls).toContain("pinta");
  });
});
