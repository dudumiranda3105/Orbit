import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listGames } from "./api";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
it("envia os filtros para list_games", () => {
  const filter = {
    installedOnly: true,
    includeHidden: false,
    sort: "name" as const,
  };
  listGames(filter);
  expect(invoke).toHaveBeenCalledWith("list_games", { filter });
});
