// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { useState } from "react";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { IdentifyGame } from "./IdentifyGame";
import type { IdentifyResult, SteamMatch } from "../../lib/services/api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
beforeEach(() => {
  vi.mocked(invoke).mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const m = (appid: number, name: string): SteamMatch => ({
  appid,
  name,
  cover: `c${appid}`,
  wide: `w${appid}`,
});
const list = [m(1, "Far Cry 4"), m(2, "Far Cry 3"), m(3, "Far Cry 5")];
const res = (status: IdentifyResult["status"], matches: SteamMatch[] = []): IdentifyResult => ({
  status,
  matches,
  names: [],
});

function show(over: Partial<Parameters<typeof IdentifyGame>[0]> = {}) {
  const onConfirm = vi.fn(),
    onSkip = vi.fn();
  render(
    <IdentifyGame
      titleId="t"
      subject={{ exePath: "D:/Jogos/Far Cry 4/fc.exe" }}
      folderName="Far Cry 4"
      folderPath="D:/Jogos/Far Cry 4"
      skipLabel="Adicionar sem identificar"
      onConfirm={onConfirm}
      onSkip={onSkip}
      {...over}
    />,
  );
  return { onConfirm, onSkip };
}
const title = () => screen.getByRole("heading").textContent;
const radios = () => screen.queryAllByRole<HTMLButtonElement>("radio");
const input = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Nome ou link do jogo" });
const btn = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const submit = () => fireEvent.submit(input().closest("form")!);
const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

it("procura sozinho, avisa que está procurando e mostra só o melhor", async () => {
  vi.useFakeTimers();
  vi.mocked(invoke).mockResolvedValue(res("suggestion", list));
  show();
  expect(title()).toBe("Procurando o jogo");
  expect(screen.getByRole("status")).toBeTruthy();
  await tick();
  expect(invoke).toHaveBeenCalledWith("identify_game", { exePath: "D:/Jogos/Far Cry 4/fc.exe" });
  expect(title()).toBe("É este jogo?");
  expect(radios()).toHaveLength(1);
  expect(radios()[0].getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText("D:/Jogos/Far Cry 4")).toBeTruthy();
});

it("É este confirma o melhor e o link segue sem identificar", () => {
  const { onConfirm, onSkip } = show({ initial: res("suggestion", list) });
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(btn("É este"));
  expect(onConfirm).toHaveBeenCalledWith(list[0]);
  fireEvent.click(btn("Adicionar sem identificar"));
  expect(onSkip).toHaveBeenCalled();
});

it("Não é tira o recusado, não escolhe nada e foca o campo", () => {
  const { onConfirm } = show({ initial: res("suggestion", list) });
  fireEvent.click(btn("Não é"));
  expect(invoke).not.toHaveBeenCalled();
  expect(title()).toBe("Qual é o jogo?");
  expect(radios().map((r) => r.textContent)).toEqual(["Far Cry 3", "Far Cry 5"]);
  expect(radios().some((r) => r.getAttribute("aria-checked") === "true")).toBe(false);
  expect(btn("Escolha um jogo").disabled).toBe(true);
  expect(document.querySelector(".ig-line path")).toBeNull();
  expect(radios().map((r) => r.tabIndex)).toEqual([0, -1]);
  expect(document.activeElement).toBe(input());
  fireEvent.click(radios()[1]);
  fireEvent.click(btn("Usar Far Cry 5"));
  expect(onConfirm).toHaveBeenCalledWith(list[2]);
});

it("setas mudam a escolha e só há um ponto de Tab", () => {
  show({ initial: res("suggestion", list), choose: true });
  fireEvent.click(radios()[0]);
  fireEvent.keyDown(radios()[0], { key: "ArrowDown" });
  expect(radios()[1].getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(radios()[1]);
  fireEvent.keyDown(radios()[1], { key: "ArrowUp" });
  fireEvent.keyDown(radios()[0], { key: "ArrowUp" });
  expect(radios().map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
});

it("busca 450 ms depois de parar de digitar, a partir de 2 letras, e Enter busca na hora", async () => {
  vi.useFakeTimers();
  vi.mocked(invoke).mockResolvedValue(res("suggestion", list));
  show({ initial: res("none") });
  type("f");
  await tick(1000);
  submit();
  expect(invoke).not.toHaveBeenCalled();
  type("fa");
  await tick(300);
  type("far");
  await tick(449);
  expect(invoke).not.toHaveBeenCalled();
  await tick(1);
  expect(invoke).toHaveBeenCalledWith("identify_game", {
    exePath: "D:/Jogos/Far Cry 4/fc.exe",
    query: "far",
  });
  expect(radios()).toHaveLength(3);
  expect(radios()[0].getAttribute("aria-checked")).toBe("true");
  expect(title()).toBe("Qual é o jogo?");
  type("far cry");
  submit();
  await tick(1000);
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("resposta antiga não substitui a mais nova e a lista atual fica durante a busca", async () => {
  vi.useFakeTimers();
  const waiting: ((r: IdentifyResult) => void)[] = [];
  vi.mocked(invoke).mockImplementation(() => new Promise((ok) => waiting.push(ok as never)));
  show({ initial: res("suggestion", list), choose: true });
  type("um");
  submit();
  expect(radios()).toHaveLength(3);
  expect(document.querySelector(".ig-list")!.className).toContain("ig-busy");
  type("dois");
  submit();
  await act(async () => waiting[1](res("suggestion", [m(9, "Novo")])));
  await act(async () => waiting[0](res("suggestion", [m(8, "Velho")])));
  expect(radios().map((r) => r.textContent)).toEqual(["Novo"]);
  expect(document.querySelector(".ig-list")!.className).not.toContain("ig-busy");
});

it("nada achado, sem internet e tentar de novo", async () => {
  show({ initial: res("none") });
  expect(title()).toBe("Não achei este jogo");
  expect(screen.getByRole("status").textContent).toContain("adicionar sem identificar");
  expect(btn("Buscar")).toBeTruthy();
  cleanup();

  vi.mocked(invoke).mockResolvedValue(res("suggestion", list));
  const { onSkip } = show({ initial: res("offline"), skipLabel: "Adicionar sem identificar" });
  expect(title()).toBe("Sem internet agora");
  expect(screen.getByRole("status").textContent).toContain("pergunta de novo");
  fireEvent.click(btn("Adicionar mesmo assim"));
  expect(onSkip).toHaveBeenCalled();
  await act(async () => fireEvent.click(btn("Tentar de novo")));
  expect(title()).toBe("É este jogo?");
});

it("na página do jogo os textos não falam em adicionar", () => {
  show({ initial: res("offline"), context: "game", onSkip: undefined });
  expect(screen.getByRole("status").textContent).not.toMatch(/dicion/);
  expect(screen.queryByRole("button", { name: /dicionar/ })).toBeNull();
});

it("erro da busca vira alerta e mantém o texto", async () => {
  vi.mocked(invoke).mockRejectedValue("A Steam recusou.");
  show({ initial: res("none") });
  type("abc");
  await act(async () => submit());
  expect(screen.getByRole("alert").textContent).toBe("A Steam recusou.");
  expect(input().value).toBe("abc");
});

it("imagem que falha tenta a deitada, depois o ícone, e confirma a que abriu", () => {
  const { onConfirm } = show({ initial: res("suggestion", list) });
  const img = () => radios()[0].querySelector("img");
  expect(img()!.getAttribute("src")).toBe("c1");
  fireEvent.error(img()!);
  expect(img()!.getAttribute("src")).toBe("w1");
  fireEvent.click(btn("É este"));
  expect(onConfirm).toHaveBeenLastCalledWith({ ...list[0], cover: "w1" });
  fireEvent.error(img()!);
  expect(img()).toBeNull();
  expect(radios()[0].querySelector("svg")).toBeTruthy();
  fireEvent.click(btn("É este"));
  expect(onConfirm).toHaveBeenLastCalledWith({ ...list[0], cover: "" });
});

it("a linha acaba no centro da linha escolhida e acompanha a rolagem", () => {
  let scrolled = 0;
  const rect = (top: number, height: number, width = 160) =>
    ({ top, height, width, bottom: top + height }) as DOMRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.getAttribute("role") === "radio")
      return rect(100 + [...this.parentElement!.children].indexOf(this) * 66 - scrolled, 60);
    return rect(100, 300);
  });
  show({ initial: res("suggestion", list), choose: true });
  const end = () => document.querySelector(".ig-line .ig-on")!.getAttribute("d")!.split(" ").pop();
  fireEvent.click(radios()[1]);
  expect(end()).toBe("96");
  fireEvent.click(radios()[2]);
  expect(end()).toBe("162");
  scrolled = 66;
  fireEvent.scroll(document.querySelector(".ig-list")!);
  expect(end()).toBe("96");
});

it("confirmado mostra o nome, o visto e as ações recebidas", () => {
  const onChange = vi.fn();
  show({
    initial: res("suggestion", list),
    confirmed: list[0],
    onChange,
    confirmedActions: <span>ações</span>,
  });
  expect(title()).toBe("Far Cry 4");
  expect(screen.getByRole("status").textContent).toBe(
    "O Orbit vai trazer a capa e a lista de conquistas.",
  );
  expect(screen.getByText("ações")).toBeTruthy();
  expect(radios()).toHaveLength(1);
  fireEvent.click(btn("Trocar"));
  expect(onChange).toHaveBeenCalled();
});

it("esperando o executável não busca nem deixa digitar", () => {
  show({ waiting: true });
  expect(title()).toBe("Procurando o jogo");
  expect(invoke).not.toHaveBeenCalled();
  expect(input().disabled).toBe(true);
});

it("capa vazia e sem imagem deitada mostra o ícone", () => {
  const bare = { ...list[0], cover: "", wide: null };
  const { onConfirm } = show({ initial: res("suggestion", [bare]) });
  expect(radios()[0].querySelector("img")).toBeNull();
  expect(radios()[0].querySelector("svg")).toBeTruthy();
  fireEvent.click(btn("É este"));
  expect(onConfirm).toHaveBeenCalledWith(bare);
});

function Held({ start }: { start: SteamMatch | null }) {
  const [confirmed, setConfirmed] = useState(start);
  return (
    <IdentifyGame
      titleId="t"
      subject={{ gameId: 1 }}
      folderName="Pasta"
      initial={res("suggestion", list)}
      confirmed={confirmed}
      onChange={() => setConfirmed(null)}
      confirmedActions={<span>ações</span>}
      onConfirm={setConfirmed}
    />
  );
}

it.each([
  ["confirmado", list[0], false],
  ["confirmado com a busca falhando", list[0], true],
  ["É este jogo?", null, false],
  ["É este jogo? com a busca falhando", null, true],
])("digitar em %s vai para a lista sem escolha e o foco fica no campo", async (_, start, fails) => {
  vi.useFakeTimers();
  vi.mocked(invoke).mockImplementation(async () => {
    if (fails) throw "Falhou.";
    return new Promise(() => {});
  });
  render(<Held start={start} />);
  input().focus();
  type("abc");
  expect(title()).toBe("Qual é o jogo?");
  expect(radios().some((r) => r.getAttribute("aria-checked") === "true")).toBe(false);
  expect(radios()).toHaveLength(3);
  expect(document.activeElement).toBe(input());
  await tick(450);
  expect(title()).toBe("Qual é o jogo?");
  expect(document.activeElement).toBe(input());
});

it("enviar a busca no confirmado também vai para a lista", () => {
  vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
  render(<Held start={list[0]} />);
  fireEvent.change(input(), { target: { value: "abc" } });
  submit();
  expect(title()).toBe("Qual é o jogo?");
});

it("escolher à mão invalida a busca pendente e o Usar espera a resposta", async () => {
  vi.useFakeTimers();
  let answer!: (r: IdentifyResult) => void;
  vi.mocked(invoke).mockImplementation(() => new Promise((ok) => (answer = ok as never)));
  const { onConfirm } = show({ initial: res("suggestion", list), choose: true });
  type("abc");
  submit();
  expect(btn("Usar Far Cry 4").disabled).toBe(true);
  fireEvent.click(radios()[1]);
  expect(btn("Usar Far Cry 3").disabled).toBe(false);
  expect(document.querySelector(".ig-busy")).toBeNull();
  await act(async () => answer(res("suggestion", [m(9, "Novo")])));
  expect(radios()).toHaveLength(3);
  fireEvent.click(btn("Usar Far Cry 3"));
  expect(onConfirm).toHaveBeenCalledWith(list[1]);
});

it("seta ou clique cancelam a busca que ainda ia sair", async () => {
  vi.useFakeTimers();
  show({ initial: res("suggestion", list), choose: true });
  type("abc");
  fireEvent.keyDown(radios()[0], { key: "ArrowDown" });
  await tick(1000);
  type("abcd");
  fireEvent.click(radios()[2]);
  await tick(1000);
  expect(invoke).not.toHaveBeenCalled();
});

it("É este é descrito pelo nome do jogo", () => {
  show({ initial: res("suggestion", list) });
  const id = btn("É este").getAttribute("aria-describedby")!;
  expect(document.getElementById(id)!.textContent).toBe("Far Cry 4");
});

it("o segundo clique de um clique duplo não aciona o botão que apareceu no lugar", () => {
  const add = vi.fn();
  function Dialog() {
    const [confirmed, setConfirmed] = useState<SteamMatch | null>(null);
    return (
      <IdentifyGame
        titleId="t"
        subject={{ gameId: 1 }}
        folderName="Pasta"
        initial={res("suggestion", list)}
        confirmed={confirmed}
        confirmedActions={<button onClick={add}>Adicionar</button>}
        onConfirm={setConfirmed}
      />
    );
  }
  render(<Dialog />);
  fireEvent.click(btn("É este"), { detail: 1 });
  fireEvent.click(btn("Adicionar"), { detail: 2 });
  expect(add).not.toHaveBeenCalled();
  const later = performance.now() + 600;
  vi.spyOn(performance, "now").mockReturnValue(later);
  fireEvent.click(btn("Adicionar"), { detail: 2 });
  expect(add).toHaveBeenCalledTimes(1);
});

it("digitar na primeira busca descarta a resposta dela e o foco fica no campo", async () => {
  vi.useFakeTimers();
  let answer!: (r: IdentifyResult) => void;
  vi.mocked(invoke).mockImplementation(() => new Promise((ok) => (answer = ok as never)));
  show();
  input().focus();
  type("a");
  expect(title()).toBe("Qual é o jogo?");
  await act(async () => answer(res("suggestion", list)));
  expect(title()).toBe("Qual é o jogo?");
  expect(radios()).toHaveLength(0);
  expect(document.activeElement).toBe(input());
});

it("Enter segurado não aciona o botão que apareceu no lugar", () => {
  show({ initial: res("suggestion", list) });
  // fireEvent devolve false quando o padrão (o clique do Enter) foi impedido
  expect(fireEvent.keyDown(btn("É este"), { key: "Enter", repeat: true })).toBe(false);
  expect(fireEvent.keyDown(btn("É este"), { key: "Enter" })).toBe(true);
});

it("o caminho só quebra depois de uma barra, sem mudar o texto", () => {
  const path = "D:\\OrbitGames\\Far Cry 4";
  show({ initial: res("suggestion", list), folderPath: path });
  const span = document.querySelector(".ig-folder span")!;
  expect(span.textContent).toBe(path);
  expect([...span.querySelectorAll("wbr")].map((w) => w.nextSibling!.textContent)).toEqual([
    "OrbitGames\\",
    "Far Cry 4",
  ]);
});
