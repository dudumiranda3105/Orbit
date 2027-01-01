// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { GameCard } from "../../lib/services/api";
import { Cover } from "../games/Cover";
import { ProfileStage } from "../profile/ProfileStage";
import { ProfileFavorites } from "../profile/ProfileFavorites";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
afterEach(cleanup);

// O RetroAchievements não informa tempo: "0 min" seria mentira.
const retro: GameCard = {
  id: 1,
  name: "Sonic",
  sources: ["retro"],
  installed: false,
  hidden: false,
  cover: null,
  minutes: 0,
  unlocked: 5,
  total: 40,
  complete: false,
  lastPlayed: 1_700_000_000,
};

const mount = (node: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  ).container;

it("o card do jogo retrô não mostra tempo", () => {
  const card = mount(<Cover game={retro} />);
  expect(card.querySelector(".hc-meta")!.textContent).toBe("5/40");
});

it("o palco do perfil mostra só o progresso do jogo retrô", () => {
  const stage = mount(<ProfileStage playingNow={null} recent={[retro]} />);
  expect(screen.getByText("5 de 40 conquistas")).toBeTruthy();
  expect(stage.textContent).not.toContain("0 min");
});

it("o favorito retrô não mostra tempo, nem no nome lido", () => {
  const favorites = mount(
    <ProfileFavorites
      favorites={[retro]}
      games={[]}
      gamesError={null}
      onRetry={() => {}}
      onEdit={() => {}}
      onPin={() => {}}
      pinning={false}
      error={null}
    />,
  );
  expect(screen.getByRole("link", { name: "1º favorito, Sonic" })).toBeTruthy();
  expect(favorites.textContent).not.toContain("0 min");
});
