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
  expect(document.querySelector(".uninstalled")).toBeTruthy();
  for (const [label, source] of [
    ["Steam", "steam"],
    ["Epic", "epic"],
    ["GOG", "gog"],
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
  fireEvent.click(screen.getByText("Só instalados"));
  fireEvent.click(screen.getByText("Mostrar escondidos"));
  fireEvent.change(screen.getByLabelText("Ordenação"), {
    target: { value: "hours" },
  });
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
