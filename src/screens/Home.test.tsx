// @vitest-environment jsdom
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { it, expect, vi, afterEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { Home } from "./Home";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(cleanup);
function show(hero: unknown) {
  vi.mocked(invoke).mockResolvedValue({
    hero,
    continueList: [],
    card: {
      name: "Teste",
      yearMinutes: 60,
      achievements: 32,
      complete: 1,
      activity: [],
    },
    recent: [],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
it("mostra o último jogo e o perfil", async () => {
  show({
    id: 1,
    name: "Teste A",
    minutes: 13800,
    installed: true,
    unlocked: 26,
    total: 44,
    sources: ["steam"],
  });
  await screen.findByText("Teste A");
  for (const t of [
    "Jogar",
    "Ver conquistas",
    "230 h",
    "26 de 44",
    "Continuar",
    "jogos 100%",
    "Conquistas recentes",
  ])
    expect(screen.getByText(t)).toBeTruthy();
});
it("orienta a primeira abertura", async () => {
  show(null);
  expect(
    await screen.findByText("Adicione sua conta Steam ou uma pasta de jogos"),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: /Configurações/ }).getAttribute("href"),
  ).toBe("/configuracoes");
});
