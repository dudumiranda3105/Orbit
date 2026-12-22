// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { it, expect, vi } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { Library } from "./Library";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
it("filtra a biblioteca e restaura jogos", async () => {
  vi.mocked(invoke).mockResolvedValue(
    Array.from({ length: 50 }, (_, id) => ({
      id,
      name: "Jogo " + id,
      hidden: id === 0,
      sources: ["steam"],
      installed: false,
      minutes: 10,
      total: 0,
      unlocked: 0,
    })),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Library />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText("50 jogos");
  fireEvent.click(screen.getByRole("button", { name: "Grade compacta" }));
  expect(document.querySelector("#biblioteca")?.getAttribute("data-density")).toBe("compact");
  expect(localStorage.getItem("orbit.library.density")).toBe("compact");
  fireEvent.click(screen.getByRole("button", { name: "Capas grandes" }));
  expect(document.querySelector(".uninstalled")).toBeTruthy();
  for (const [label, source] of [
    ["Steam", "steam"],
    ["Emulador", "emu"],
    ["Sem loja", "folder"],
    ["Todos", undefined],
  ]) {
    fireEvent.click(screen.getByText(label!));
    await waitFor(() =>
      expect(invoke).toHaveBeenLastCalledWith("list_games", {
        filter: expect.objectContaining({ source }),
      }),
    );
  }
  fireEvent.click(screen.getByText("Steam"));
  fireEvent.click(screen.getByText("Histórico local"));
  await waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith("list_games", {
      filter: expect.objectContaining({ source: "steam", steamOrigin: "history" }),
    }),
  );
  fireEvent.click(screen.getByText("Família"));
  await waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith("list_games", {
      filter: expect.objectContaining({
        source: "steam",
        steamOrigin: "family",
      }),
    }),
  );
  fireEvent.click(screen.getByText("Só instalados"));
  fireEvent.click(screen.getByText("Mostrar escondidos"));
  const sort = screen.getByRole("button", { name: "Ordenação" });
  fireEvent.click(sort);
  const selected = screen.getByRole("menuitemradio", { checked: true });
  expect(document.activeElement).toBe(selected);
  fireEvent.keyDown(selected, { key: "ArrowDown" });
  const byName = screen.getByRole("menuitemradio", { name: "Nome" });
  expect(document.activeElement).toBe(byName);
  fireEvent.keyDown(byName, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(sort);
  fireEvent.click(sort);
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Horas" }));
  expect(document.activeElement).toBe(sort);
  await waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith("list_games", {
      filter: expect.objectContaining({
        sort: "hours",
        installedOnly: true,
        includeHidden: true,
      }),
    }),
  );
  fireEvent.click(await screen.findByText("Mostrar de novo"));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("update_game", {
      id: 0,
      patch: { hidden: false },
    }),
  );
});
