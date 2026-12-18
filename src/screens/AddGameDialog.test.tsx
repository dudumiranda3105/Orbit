// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { it, expect, vi, afterEach } from "vitest";
import { AddGameDialog } from "./AddGameDialog";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: async () => "C:/Orbit/game.exe",
}));
afterEach(cleanup);
it.each([true, false])(
  "inspeciona o executável com emulador %s",
  async (found) => {
    vi.mocked(invoke)
      .mockReset()
      .mockResolvedValueOnce({
        suggestedName: "Orbit",
        covers: ["abc"],
        emu: found ? { emulator: "Goldberg", count: 50, appid: 42 } : null,
      })
      .mockResolvedValue(1);
    render(<AddGameDialog onClose={vi.fn()} onAdded={vi.fn()} />);
    fireEvent.click(screen.getByText("Escolher executável"));
    expect(await screen.findByDisplayValue("Orbit")).toBeTruthy();
    expect(
      screen.getByText(
        found
          ? "Encontramos conquistas do Goldberg, 50 conquistas"
          : "Nenhuma conquista encontrada",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Escolher a pasta na mão")).toBeTruthy();
    fireEvent.click(screen.getByText("Adicionar à biblioteca"));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("add_manual_game", {
        game: expect.objectContaining({
          name: "Orbit",
          exePath: "C:/Orbit/game.exe",
          cover: "abc",
          appid: found ? 42 : undefined,
        }),
      }),
    );
  },
);
