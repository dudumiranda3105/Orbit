// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { Library } from "./Library";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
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
    ["Emulador", "retro"],
    ["Sem loja", "folder"],
    ["Todas", undefined],
  ]) {
    fireEvent.click(screen.getByRole("button", { name: label! }));
    await waitFor(() =>
      expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "list_games").slice(-1)[0][1]).toEqual({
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
  fireEvent.click(screen.getByRole("button", { name: "Instalados" }));
  fireEvent.click(screen.getByRole("button", { name: "Escondidos" }));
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

it("mantém os membros vistos e a foto do card move o sistema", async () => {
  const ana = { steamId: "1", name: "Ana", avatar: null };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd !== "list_games") return cmd === "account_status" ? [] : {};
    const source = (args as { filter?: { source?: string } } | undefined)?.filter?.source;
    if (source === "retro") return [];
    return [{ id: 1, name: "Jogo da Ana", sources: ["steam"], installed: true, minutes: 0, total: 0, unlocked: 0, sharedBy: [ana] }];
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Library />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const planet = await screen.findByRole("button", { name: "Ana" });
  fireEvent.click(screen.getByRole("button", { name: "Filtrar jogos de Ana" }));
  expect(planet.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));
  expect(planet.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(screen.getByText("Emulador"));
  await screen.findByText("Nenhum jogo com esses filtros");
  expect(screen.getByRole("button", { name: "Ana" })).toBeTruthy();
});

it("não mostra estado vazio enquanto o dado é provisório", async () => {
  let release: (games: unknown[]) => void = () => {};
  let hold = false;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd !== "list_games") return cmd === "account_status" ? [] : {};
    if (hold) return new Promise<unknown[]>((resolve) => (release = resolve));
    const source = (args as { filter?: { source?: string } } | undefined)?.filter?.source;
    return source === "retro"
      ? []
      : [{ id: 1, name: "Um", sources: ["steam"], installed: true, minutes: 0, total: 0, unlocked: 0 }];
  });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Library />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText("1 jogo");
  fireEvent.click(screen.getByText("Emulador"));
  await screen.findByText("Nenhum jogo com esses filtros");
  client.removeQueries({ queryKey: ["library"], type: "inactive" });
  hold = true;
  fireEvent.click(screen.getByRole("button", { name: "Todas" }));
  expect(screen.queryByText("Sua biblioteca está vazia")).toBeNull();
  expect(screen.queryByText("Nenhum jogo com esses filtros")).toBeNull();
  await waitFor(() => expect(invoke).toHaveBeenLastCalledWith("list_games", expect.anything()));
  release([]);
  await screen.findByText("Sua biblioteca está vazia");
});

const game = (id: number, name: string, extra: object) => ({
  id,
  name,
  sources: ["steam"],
  installed: true,
  minutes: 0,
  total: 0,
  unlocked: 0,
  ...extra,
});
const mixed = [
  game(1, "Um", {}),
  game(2, "Dois", { total: 5 }),
  game(3, "Três", { minutes: 10, total: 5, unlocked: 2 }),
  game(4, "Quatro", { minutes: 20, total: 5, unlocked: 5, complete: true }),
  game(5, "Cinco", { minutes: 30 }),
];
const moon = (name: string) =>
  within(screen.getByRole("group", { name: "Filtrar por progresso" })).getByRole("button", {
    name: new RegExp("^" + name),
  });
const moonCounts = () =>
  ["Todos", "Em andamento", "Órbita fechada", "Nunca jogados"].map(
    (name) => moon(name).querySelector("small")!.textContent,
  );

function renderLibrary() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Library />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("não conta os jogos antes de os dados chegarem", () => {
  vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
  renderLibrary();
  expect(moonCounts()).toEqual(["", "", "", ""]);
});

it("conta cada lua com os outros filtros, combina Com conquistas e limpa tudo", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "list_games" ? mixed : {}));
  renderLibrary();
  await screen.findByText("5 jogos");
  expect(moonCounts()).toEqual(["5", "2", "1", "2"]);
  const achievements = screen.getByRole("button", { name: "Com conquistas" });
  fireEvent.click(achievements);
  expect(achievements.getAttribute("aria-pressed")).toBe("true");
  expect(moonCounts()).toEqual(["3", "1", "1", "1"]);
  fireEvent.click(moon("Nunca jogados"));
  await screen.findByText("1 jogo");
  expect(document.querySelectorAll(".grid .lib-card-slot")).toHaveLength(1);
  expect(document.querySelector(".grid")!.textContent).toContain("Dois");
  // o próprio progresso não muda as contagens
  expect(moonCounts()).toEqual(["3", "1", "1", "1"]);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Três" } });
  await screen.findByText("Nenhum jogo com esses filtros");
  expect(moonCounts()).toEqual(["1", "1", "0", "0"]);
  fireEvent.click(screen.getAllByRole("button", { name: "Limpar filtros" })[0]);
  await screen.findByText("5 jogos");
  expect(achievements.getAttribute("aria-pressed")).toBe("false");
  expect(moon("Todos").getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("button", { name: "Limpar filtros" })).toBeNull();
});

function Where() {
  const { pathname, state } = useLocation();
  return <p>{`${pathname} ${(state as { section?: string } | null)?.section}`}</p>;
}
const emptyRetro = (user: string | null) =>
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "account_status")
      return [{ kind: "retro", state: user ? "connected" : "missing_key", detail: "", count: null, user }];
    if (cmd !== "list_games") return {};
    return (args as { filter: { source?: string } }).filter.source === "retro"
      ? []
      : [game(1, "Um", {})];
  });
const openEmulator = async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<Library />} />
          <Route path="/configuracoes" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText("1 jogo");
  fireEvent.click(screen.getByRole("button", { name: "Emulador" }));
};

it("sem conta ligada, o Emulador vazio convida a conectar o RetroAchievements", async () => {
  emptyRetro(null);
  await openEmulator();
  await screen.findByText("Conecte o RetroAchievements para ver seus jogos retrô");
  fireEvent.click(screen.getByRole("button", { name: "Conectar" }));
  expect(screen.getByText("/configuracoes contas")).toBeTruthy();
});

it("com a conta ligada, o Emulador vazio é só um filtro sem jogos", async () => {
  emptyRetro("Ana");
  await openEmulator();
  await screen.findByText("Nenhum jogo com esses filtros");
  expect(screen.queryByText(/Conecte o RetroAchievements/)).toBeNull();
});

it("conta como Em andamento o jogo com data de jogo e sem minutos", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "list_games"
      ? [game(1, "Sonic", { sources: ["retro"], installed: false, lastPlayed: 1_700_000_000, total: 40, unlocked: 5 })]
      : {},
  );
  renderLibrary();
  await screen.findByText("1 jogo");
  expect(moonCounts()).toEqual(["1", "1", "0", "0"]);
});

it("com outro filtro ligado, o Emulador vazio não convida a conectar", async () => {
  emptyRetro(null);
  await openEmulator();
  const invite = "Conecte o RetroAchievements para ver seus jogos retrô";
  await screen.findByText(invite);
  for (const name of ["Instalados", "Com conquistas", "Escondidos"]) {
    fireEvent.click(screen.getByRole("button", { name }));
    await screen.findByText("Nenhum jogo com esses filtros");
    expect(screen.queryByText(invite)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name }));
    await screen.findByText(invite);
  }
  fireEvent.click(moon("Em andamento"));
  await screen.findByText("Nenhum jogo com esses filtros");
  fireEvent.click(moon("Todos"));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "son" } });
  await screen.findByText("Nenhum jogo com esses filtros");
  expect(screen.queryByText(invite)).toBeNull();
});
