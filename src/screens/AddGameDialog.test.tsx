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
      .mockRejectedValueOnce("sem busca")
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
it("começa com o lugar da capa vazio e mostra a capa escolhida grande", async () => {
  vi.mocked(invoke)
    .mockReset()
    .mockResolvedValueOnce({ suggestedName: "Orbit", covers: ["abc", "def"], emu: null })
    .mockRejectedValueOnce("sem busca");
  render(<AddGameDialog onClose={vi.fn()} onAdded={vi.fn()} />);
  expect(screen.getByText("A capa aparece aqui")).toBeTruthy();
  expect(document.querySelector(".adg-preview img")).toBeNull();
  fireEvent.click(screen.getByText("Escolher executável"));
  await screen.findByDisplayValue("Orbit");
  const big = () => document.querySelector(".adg-preview img")?.getAttribute("src");
  expect(big()).toBe("abc");
  fireEvent.click(screen.getByRole("button", { name: "Capa 2" }));
  expect(big()).toBe("def");
  fireEvent.click(screen.getByRole("button", { name: "Capa 2" }));
  expect(big()).toBeUndefined();
});

it("com erro continua aberto e mostra o motivo", async () => {
  vi.mocked(invoke)
    .mockReset()
    .mockResolvedValueOnce({ suggestedName: "Orbit", covers: [], emu: null })
    .mockRejectedValueOnce("sem busca")
    .mockRejectedValue("Jogo já adicionado.");
  const onClose = vi.fn();
  render(<AddGameDialog onClose={onClose} onAdded={vi.fn()} />);
  fireEvent.click(screen.getByText("Escolher executável"));
  await screen.findByDisplayValue("Orbit");
  fireEvent.click(screen.getByText("Adicionar à biblioteca"));
  expect((await screen.findByRole("alert")).textContent).toBe("Jogo já adicionado.");
  expect(onClose).not.toHaveBeenCalled();
});

it("enquanto adiciona não fecha", async () => {
  vi.mocked(invoke)
    .mockReset()
    .mockResolvedValueOnce({ suggestedName: "Orbit", covers: [], emu: null })
    .mockRejectedValueOnce("sem busca")
    .mockImplementation(() => new Promise(() => {}));
  const onClose = vi.fn();
  render(<AddGameDialog onClose={onClose} onAdded={vi.fn()} />);
  fireEvent.click(screen.getByText("Escolher executável"));
  await screen.findByDisplayValue("Orbit");
  fireEvent.click(screen.getByText("Adicionar à biblioteca"));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Fechar" }).disabled).toBe(true);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
});

it("capa que falha sai da lista e não é enviada", async () => {
  vi.mocked(invoke)
    .mockReset()
    .mockResolvedValueOnce({ suggestedName: "Orbit", covers: ["abc", "def"], emu: null })
    .mockRejectedValueOnce("sem busca")
    .mockResolvedValue(1);
  render(<AddGameDialog onClose={vi.fn()} onAdded={vi.fn()} />);
  fireEvent.click(screen.getByText("Escolher executável"));
  await screen.findByDisplayValue("Orbit");
  const big = () => document.querySelector(".adg-preview img");
  const covers = () => screen.queryAllByRole("button", { name: /^Capa / });
  fireEvent.error(big()!);
  expect(covers()).toHaveLength(1);
  expect(big()!.getAttribute("src")).toBe("def");
  expect(covers()[0].getAttribute("aria-pressed")).toBe("true");
  fireEvent.error(covers()[0].querySelector("img")!);
  expect(covers()).toHaveLength(0);
  expect(big()).toBeNull();
  fireEvent.click(screen.getByText("Adicionar à biblioteca"));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("add_manual_game", {
      game: expect.objectContaining({ cover: null }),
    }),
  );
});

it("última capa quebrada volta para uma boa, e imagem enviada que falha avisa", async () => {
  vi.mocked(invoke)
    .mockReset()
    .mockResolvedValueOnce({ suggestedName: "Orbit", covers: ["abc", "def"], emu: null })
    .mockRejectedValueOnce("sem busca")
    .mockResolvedValue("minha.png");
  render(<AddGameDialog onClose={vi.fn()} onAdded={vi.fn()} />);
  fireEvent.click(screen.getByText("Escolher executável"));
  await screen.findByDisplayValue("Orbit");
  const big = () => document.querySelector(".adg-preview img");
  fireEvent.click(screen.getByRole("button", { name: "Capa 2" }));
  fireEvent.error(big()!);
  expect(big()!.getAttribute("src")).toBe("abc");
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
  await waitFor(() => expect(big()!.getAttribute("src")).toBe("minha.png"));
  fireEvent.error(big()!);
  expect(screen.getByRole("alert").textContent).toContain("Não consegui abrir essa imagem");
  expect(big()!.getAttribute("src")).toBe("abc");
});

it("buscar capas não traz de volta a imagem enviada que falhou", async () => {
  vi.mocked(invoke)
    .mockReset()
    .mockResolvedValueOnce({ suggestedName: "Orbit", covers: ["abc"], emu: null })
    .mockRejectedValueOnce("sem busca")
    .mockResolvedValueOnce("minha.png")
    .mockResolvedValue(["nova"]);
  render(<AddGameDialog onClose={vi.fn()} onAdded={vi.fn()} />);
  fireEvent.click(screen.getByText("Escolher executável"));
  await screen.findByDisplayValue("Orbit");
  const big = () => document.querySelector(".adg-preview img");
  fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
  await waitFor(() => expect(big()!.getAttribute("src")).toBe("minha.png"));
  fireEvent.error(big()!);
  fireEvent.click(screen.getByRole("button", { name: "Buscar capas" }));
  await waitFor(() => expect(big()!.getAttribute("src")).toBe("nova"));
  const list = [...document.querySelectorAll(".adg-covers img")].map((i) => i.getAttribute("src"));
  expect(list).toEqual(["nova", "abc"]);
  expect(screen.queryByRole("alert")).toBeNull();
});

const inspected = {
  suggestedName: "Orbit",
  covers: ["abc", "s1"],
  emu: { emulator: "Goldberg", count: 3, appid: 42 },
};
const found = (status: string, ...appids: number[]) => ({
  status,
  names: [],
  matches: appids.map((appid) => ({
    appid,
    name: "Jogo da Steam " + appid,
    cover: "s" + appid,
    wide: null,
  })),
});

function commands(identify: unknown, inspect = inspected) {
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (cmd) => {
      if (cmd === "inspect_exe") return inspect;
      if (cmd === "identify_game") return identify;
      return 7;
    });
  render(<AddGameDialog onClose={vi.fn()} onAdded={vi.fn()} />);
  fireEvent.click(screen.getByText("Escolher executável"));
}
const added = (game: object) =>
  waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("add_manual_game", {
      game: expect.objectContaining(game),
    }),
  );
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const covers = () =>
  [...document.querySelectorAll(".adg-covers img")].map((i) => i.getAttribute("src"));
const heading = () => screen.getByRole("heading", { level: 2 }).textContent;

it("com certeza preenche o formulário e Trocar abre a escolha", async () => {
  commands(found("certain", 1));
  expect(await screen.findByDisplayValue("Jogo da Steam 1")).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith("identify_game", { exePath: "C:/Orbit/game.exe" });
  expect(screen.getByText("Reconhecido na Steam: Jogo da Steam 1")).toBeTruthy();
  expect(covers()).toEqual(["s1", "abc"]);
  press("Trocar o jogo reconhecido");
  expect(heading()).toBe("Qual é o jogo?");
  press("Usar Jogo da Steam 1");
  press("Adicionar à biblioteca");
  await added({ appid: 1, name: "Jogo da Steam 1", cover: "s1" });
});

it("sugestão pede confirmação e adiciona com o número confirmado", async () => {
  commands(found("suggestion", 5, 6), { ...inspected, suggestedName: "Far Cry" });
  expect(await screen.findByRole("button", { name: "É este" })).toBeTruthy();
  // o nome que o executável disse, não o da subpasta
  expect(document.querySelector(".ig-folder b")!.textContent).toBe("Far Cry");
  press("É este");
  expect(heading()).toBe("Jogo da Steam 5");
  press("Trocar");
  fireEvent.click(screen.getByRole("radio", { name: "Jogo da Steam 6" }));
  press("Usar Jogo da Steam 6");
  press("Adicionar à biblioteca");
  await added({ appid: 6, name: "Jogo da Steam 6", cover: "s6" });
});

it("Ajustar nome e capa abre o formulário preenchido, sem capa repetida", async () => {
  commands(found("suggestion", 1));
  await screen.findByRole("button", { name: "É este" });
  press("É este");
  press("Ajustar nome e capa");
  expect(screen.getByDisplayValue("Jogo da Steam 1")).toBeTruthy();
  expect(covers()).toEqual(["s1", "abc"]);
  press("Adicionar à biblioteca");
  await added({ appid: 1, cover: "s1" });
});

it("sem identificar usa o que o executável disse e deixa voltar", async () => {
  commands(found("suggestion", 5));
  await screen.findByRole("button", { name: "É este" });
  press("É este");
  press("Ajustar nome e capa");
  press("Trocar o jogo reconhecido");
  press("Adicionar sem identificar");
  expect(screen.getByDisplayValue("Orbit")).toBeTruthy();
  expect(covers()).toEqual(["abc", "s1"]);
  press("Identificar o jogo");
  expect(heading()).toBe("É este jogo?");
  press("Adicionar sem identificar");
  press("Adicionar à biblioteca");
  await added({ appid: 42, name: "Orbit", cover: "abc" });
});

it("sem internet, adicionar mesmo assim abre o formulário", async () => {
  commands(found("offline"));
  await screen.findByRole("button", { name: "Adicionar mesmo assim" });
  press("Adicionar mesmo assim");
  expect(screen.getByDisplayValue("Orbit")).toBeTruthy();
});

it("trocar o executável limpa o jogo reconhecido e identifica de novo", async () => {
  commands(found("certain", 1));
  await screen.findByDisplayValue("Jogo da Steam 1");
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "identify_game") throw "sem busca";
    return base(cmd, args);
  });
  press("Trocar");
  expect(await screen.findByDisplayValue("Orbit")).toBeTruthy();
  expect(screen.queryByText(/Reconhecido na Steam/)).toBeNull();
  press("Adicionar à biblioteca");
  await added({ appid: 42, cover: "abc" });
});

it("jogo reconhecido sem capa mostra Sem capa e nunca envia texto vazio", async () => {
  const bare = {
    status: "certain",
    names: [],
    matches: [{ appid: 1, name: "Jogo sem arte", cover: "", wide: null }],
  };
  commands(bare, { ...inspected, covers: [] });
  await screen.findByDisplayValue("Jogo sem arte");
  expect(screen.getByText("Sem capa")).toBeTruthy();
  expect(covers()).toEqual([]);
  press("Adicionar à biblioteca");
  await added({ appid: 1, cover: null });
});

it("reconfirmar o mesmo jogo mantém o nome e as capas ajustados", async () => {
  commands(found("certain", 1));
  const field = await screen.findByDisplayValue("Jogo da Steam 1");
  fireEvent.change(field, { target: { value: "Meu nome" } });
  fireEvent.click(screen.getByRole("button", { name: "Capa 2" }));
  press("Trocar o jogo reconhecido");
  press("Usar Jogo da Steam 1");
  press("Ajustar nome e capa");
  expect(screen.getByDisplayValue("Meu nome")).toBeTruthy();
  press("Adicionar à biblioteca");
  await added({ appid: 1, name: "Meu nome", cover: "abc" });
});

it("depois de Sem internet, Identificar o jogo tenta de novo sozinho", async () => {
  commands(found("offline"));
  await screen.findByRole("button", { name: "Adicionar mesmo assim" });
  press("Adicionar mesmo assim");
  const searches = () =>
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "identify_game").length;
  expect(searches()).toBe(1);
  press("Identificar o jogo");
  expect(heading()).toBe("Procurando o jogo");
  await waitFor(() => expect(searches()).toBe(2));
});

it("dá para seguir sem identificar enquanto procura, e a resposta atrasada não muda nada", async () => {
  let answer!: (v: unknown) => void;
  commands(new Promise((ok) => (answer = ok)));
  fireEvent.click(await screen.findByRole("button", { name: "Adicionar sem identificar" }));
  expect(screen.getByDisplayValue("Orbit")).toBeTruthy();
  answer(found("certain", 1));
  await new Promise((ok) => setTimeout(ok, 0));
  expect(screen.getByDisplayValue("Orbit")).toBeTruthy();
  expect(screen.queryByText(/Reconhecido na Steam/)).toBeNull();
  press("Adicionar à biblioteca");
  await added({ appid: 42, name: "Orbit", cover: "abc" });
});

/** O que foi enviado ao adicionar. */
async function sent() {
  const call = () => vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === "add_manual_game");
  await waitFor(() => expect(call()).toBeTruthy());
  return (call()![1] as { game: Record<string, unknown> }).game;
}

it.each([
  ["É este", ["É este", "Adicionar à biblioteca"]],
  ["Usar", ["Não é", "radio", "Usar Jogo da Steam 6", "Adicionar à biblioteca"]],
  ["Ajustar", ["É este", "Ajustar nome e capa", "Adicionar à biblioteca"]],
])("escolha na Ligação vai como confirmada: %s", async (_, steps) => {
  commands(found("suggestion", 5, 6));
  await screen.findByRole("button", { name: "É este" });
  for (const step of steps)
    if (step === "radio") fireEvent.click(screen.getByRole("radio", { name: "Jogo da Steam 6" }));
    else press(step);
  expect((await sent()).confirmed).toBe(true);
});

it("trocar um reconhecido, mesmo pelo mesmo jogo, vai como confirmado", async () => {
  commands(found("certain", 1));
  await screen.findByDisplayValue("Jogo da Steam 1");
  press("Trocar o jogo reconhecido");
  press("Usar Jogo da Steam 1");
  press("Adicionar à biblioteca");
  expect((await sent()).confirmed).toBe(true);
});

it("reconhecido sozinho não vai como confirmado", async () => {
  commands(found("certain", 1));
  await screen.findByDisplayValue("Jogo da Steam 1");
  press("Adicionar à biblioteca");
  const game = await sent();
  expect(game.appid).toBe(1);
  expect(game).not.toHaveProperty("confirmed");
});

it("sem identificar, mesmo depois de ter confirmado, leva o número do save sem confirmação", async () => {
  commands(found("suggestion", 5));
  await screen.findByRole("button", { name: "É este" });
  press("É este");
  press("Ajustar nome e capa");
  press("Trocar o jogo reconhecido");
  press("Adicionar sem identificar");
  press("Adicionar à biblioteca");
  const game = await sent();
  expect(game.appid).toBe(42);
  expect(game).not.toHaveProperty("confirmed");
});

it.each(["tela confirmado", "formulário"])(
  "recusa ao adicionar aparece no alerta sem fechar: %s",
  async (where) => {
    commands(found("suggestion", 5));
    await screen.findByRole("button", { name: "É este" });
    press("É este");
    if (where === "formulário") press("Ajustar nome e capa");
    vi.mocked(invoke).mockRejectedValue("Este jogo já vem de uma loja.");
    press("Adicionar à biblioteca");
    expect((await screen.findByRole("alert")).textContent).toBe("Este jogo já vem de uma loja.");
    expect(screen.getByRole("dialog")).toBeTruthy();
  },
);
