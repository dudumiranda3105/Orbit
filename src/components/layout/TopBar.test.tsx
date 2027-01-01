// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { TopBar } from "./TopBar";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => false,
  convertFileSrc: (p: string) => p,
}));

const games = [
  { id: 1, name: "Celeste", cover: "https://x/c.jpg" },
  { id: 2, name: "Céu de Orbit", cover: null },
  { id: 3, name: "Hades", cover: null },
];
let fail = false;

beforeEach(() => {
  fail = false;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "home") return { card: { name: "Dudu", achievements: 2355, complete: 19 } };
    if (cmd === "list_games") {
      if (fail) throw new Error("x");
      return games;
    }
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Element.prototype as { animate?: unknown }).animate;
});

let go: (to: string) => void;
function Probe() {
  go = useNavigate();
  return <p data-testid="path">{useLocation().pathname}</p>;
}
function mount(path = "/", strict = false) {
  const tree = (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <TopBar />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}
const page = () => screen.getByTestId("path").textContent;
const planet = (name: string) => screen.getByRole("link", { name });
const lit = () =>
  Array.from(document.querySelectorAll(".top-pl.lit")).map((e) => e.textContent);
const input = () => screen.getByRole("textbox", { name: "Buscar jogo" });
const lens = () => screen.getByRole("button", { name: "Buscar jogo" });
const field = () => document.querySelector(".top-field")!;
const open = () => fireEvent.click(lens());

it("marca a aba certa em cada rota", () => {
  mount("/");
  expect(planet("Home").getAttribute("aria-current")).toBe("page");
  expect(lit()).toEqual(["Home"]);
  act(() => go("/biblioteca"));
  expect(planet("Biblioteca").getAttribute("aria-current")).toBe("page");
  act(() => go("/jogo/1"));
  expect(planet("Biblioteca").classList.contains("on")).toBe(true);
  expect(planet("Biblioteca").getAttribute("aria-current")).toBe("true");
  expect(planet("Home").hasAttribute("aria-current")).toBe(false);
  expect(lit()).toEqual(["Biblioteca"]);
  act(() => go("/perfil"));
  expect(document.querySelectorAll(".top-pl.on")).toHaveLength(0);
  expect(lit()).toEqual([]);
  act(() => go("/configuracoes"));
  expect(screen.getByRole("link", { name: "Configurações" }).getAttribute("aria-current")).toBe("page");
  expect(lit()).toEqual([]);
});

it("mostra o nome e a contagem do perfil", async () => {
  mount();
  expect(await screen.findByText("2.355 conquistas")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Perfil de Dudu" })).toBeTruthy();
});

it("abre a busca, navega pelas setas e abre o jogo com Enter", async () => {
  mount();
  expect(field().hasAttribute("inert")).toBe(true);
  open();
  expect(field().hasAttribute("inert")).toBe(false);
  expect(document.activeElement).toBe(input());
  fireEvent.change(input(), { target: { value: "ce" } });
  await screen.findByRole("button", { name: "Celeste" });
  const selected = () => document.querySelector(".top-res .selected")?.textContent;
  expect(selected()).toBe("Celeste");
  fireEvent.keyDown(input(), { key: "ArrowDown" });
  expect(selected()).toBe("Céu de Orbit");
  fireEvent.keyDown(input(), { key: "ArrowDown" });
  expect(selected()).toBe("Celeste");
  fireEvent.keyDown(input(), { key: "ArrowUp" });
  fireEvent.keyDown(input(), { key: "Enter" });
  expect(page()).toBe("/jogo/2");
  expect(field().hasAttribute("inert")).toBe(true);
});

it("Esc fecha e devolve o foco à lupa; sair do foco fecha", () => {
  mount();
  open();
  fireEvent.change(input(), { target: { value: "ha" } });
  fireEvent.keyDown(input(), { key: "Escape" });
  expect(field().hasAttribute("inert")).toBe(true);
  expect(document.activeElement).toBe(lens());
  expect((input() as HTMLInputElement).value).toBe("");
  open();
  act(() => planet("Home").focus());
  expect(field().hasAttribute("inert")).toBe(true);
});

it("Ctrl K abre a busca, mas não com um diálogo aberto", () => {
  mount();
  const dialog = document.body.appendChild(document.createElement("dialog"));
  dialog.setAttribute("open", "");
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(field().hasAttribute("inert")).toBe(true);
  dialog.remove();
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  expect(field().hasAttribute("inert")).toBe(false);
  expect(document.activeElement).toBe(input());
});

it("avisa quando nada é encontrado e quando a busca falha", async () => {
  mount();
  open();
  fireEvent.change(input(), { target: { value: "ha" } });
  await screen.findByRole("button", { name: "Hades" });
  fireEvent.change(input(), { target: { value: "zzz" } });
  expect(screen.getByText("Nenhum jogo encontrado")).toBeTruthy();
  cleanup();
  fail = true;
  mount();
  open();
  fireEvent.change(input(), { target: { value: "ha" } });
  expect(await screen.findByText("Falha na busca")).toBeTruthy();
});

it("sem animate o anel acende direto", () => {
  mount();
  act(() => go("/conquistas"));
  expect(lit()).toEqual(["Conquistas"]);
});

function fakeAnimate() {
  const cancel = vi.fn();
  const animate = vi.fn((_f: Keyframe[], _o: KeyframeAnimationOptions) => ({ cancel }));
  (Element.prototype as { animate?: unknown }).animate = animate;
  return { animate, cancel };
}

for (const strict of [false, true])
  it(`cometa viaja e cancela na troca seguinte${strict ? " em StrictMode" : ""}`, () => {
    const { animate, cancel } = fakeAnimate();
    vi.useFakeTimers();
    mount("/", strict);
    expect(animate).not.toHaveBeenCalled();
    act(() => go("/conquistas"));
    expect(animate).toHaveBeenCalledTimes(11); // cabeça, cauda e 9 faíscas
    expect(animate.mock.calls[0][0]).toHaveLength(49);
    expect(animate.mock.calls[0][1].duration).toBe(1000);
    expect(animate.mock.calls[1][0]).toHaveLength(49);
    expect(animate.mock.calls[2][1].delay).toBeCloseTo(240);
    expect(lit()).toEqual([]);
    act(() => void vi.advanceTimersByTime(840));
    expect(lit()).toEqual(["Conquistas"]);
    expect(cancel).not.toHaveBeenCalled();
    act(() => go("/biblioteca"));
    expect(cancel).toHaveBeenCalledTimes(11);
    expect(animate).toHaveBeenCalledTimes(22);
    cleanup();
    expect(cancel).toHaveBeenCalledTimes(22);
  });

it("o cometa vira para o lado em que viaja", () => {
  const { animate } = fakeAnimate();
  const head = () => String(animate.mock.calls[animate.mock.calls.length - 11][0][0].transform);
  mount("/");
  act(() => go("/conquistas"));
  expect(head()).toContain("scaleX(1)");
  expect(document.querySelectorAll(".top-comet em")).toHaveLength(9);
  cleanup();
  mount("/conquistas");
  act(() => go("/"));
  expect(head()).toContain("scaleX(-1)");
});

it("a nova viagem parte de onde a anterior estava", () => {
  const { animate } = fakeAnimate();
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  mount("/");
  act(() => go("/conquistas"));
  clock.mockReturnValue(500); // metade do trajeto: a cabeça está na Biblioteca
  act(() => go("/"));
  expect(animate).toHaveBeenCalledTimes(22);
  const [frames, options] = animate.mock.calls[11];
  expect(options.duration).toBe(740);
  const radius = (162 ** 2 + 13 ** 2) / 26;
  const angle = (Math.asin(-54 / radius) * 180 / Math.PI).toFixed(3);
  expect(String(frames[0].transform)).toContain(`rotate(${angle}deg)`);
  clock.mockRestore();
});

it("com movimento reduzido não viaja e o anel acende no destino", () => {
  const { animate } = fakeAnimate();
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  mount("/");
  act(() => go("/conquistas"));
  expect(animate).not.toHaveBeenCalled();
  expect(lit()).toEqual(["Conquistas"]);
});

it("clicar dentro da busca não tira o foco do campo", async () => {
  mount();
  open();
  // mouseDown devolve false quando o padrão (mover o foco) foi impedido
  const inner = field().querySelectorAll("svg, kbd");
  expect(inner).toHaveLength(2);
  for (const el of [field(), ...inner]) expect(fireEvent.mouseDown(el)).toBe(false);
  expect(fireEvent.mouseDown(input())).toBe(true);
  fireEvent.change(input(), { target: { value: "ha" } });
  const hit = await screen.findByRole("button", { name: "Hades" });
  expect(fireEvent.mouseDown(hit)).toBe(false);
  expect(fireEvent.mouseDown(document.querySelector(".top-res")!)).toBe(false);
  expect(document.activeElement).toBe(input());
  fireEvent.click(hit);
  expect(page()).toBe("/jogo/3");
});

it("pointerdown fora da busca fecha, mesmo sem perder o foco", () => {
  const remove = vi.spyOn(document, "removeEventListener");
  mount();
  open();
  fireEvent.pointerDown(field());
  expect(field().hasAttribute("inert")).toBe(false);
  fireEvent.pointerDown(document.querySelector(".top")!);
  expect(field().hasAttribute("inert")).toBe(true);
  expect(remove).toHaveBeenCalledWith("pointerdown", expect.any(Function));
  remove.mockRestore();
});

it("Escape num resultado fecha; a lupa sai do Tab com a busca aberta", async () => {
  mount();
  expect(lens().tabIndex).toBe(0);
  open();
  expect(lens().tabIndex).toBe(-1);
  fireEvent.change(input(), { target: { value: "ha" } });
  const hit = await screen.findByRole("button", { name: "Hades" });
  act(() => hit.focus());
  fireEvent.keyDown(hit, { key: "Escape" });
  expect(field().hasAttribute("inert")).toBe(true);
  expect(document.activeElement).toBe(lens());
  expect(lens().tabIndex).toBe(0);
});

it("não diz que nada foi encontrado enquanto a consulta não termina", async () => {
  vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
  mount();
  open();
  fireEvent.change(input(), { target: { value: "ha" } });
  await act(async () => {});
  expect(screen.queryByText("Nenhum jogo encontrado")).toBeNull();
  expect(document.querySelector(".top-res")).toBeNull();
});

it("volta do perfil partindo do último planeta", () => {
  const { animate } = fakeAnimate();
  mount("/");
  act(() => go("/perfil"));
  act(() => go("/biblioteca"));
  expect(animate.mock.calls[0][1].duration).toBe(740);
});

it("mudar o espaço entre os planetas não dispara viagem", () => {
  const { animate } = fakeAnimate();
  let width = 1280;
  let resize = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: () => void) {
        resize = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  mount("/conquistas");
  width = 900;
  act(() => resize());
  expect(animate).not.toHaveBeenCalled();
  const radius = (129 ** 2 + 10 ** 2) / 20;
  expect(planet("Conquistas").style.left).toBe("252px");
  expect(parseFloat(planet("Conquistas").style.top)).toBeCloseTo(20 + radius - Math.sqrt(radius ** 2 - 43 ** 2));
  act(() => go("/"));
  // parte do planeta certo já no arco menor
  const angle = ((Math.asin(43 / radius) * 180) / Math.PI).toFixed(3);
  expect(animate.mock.calls[0][0][0].transform).toContain(`rotate(${angle}deg)`);
  vi.restoreAllMocks();
});

it.each([["square", true], ["round", false], [undefined, false]])(
  "desenha a foto do topo no formato %s",
  async (avatarShape, square) => {
    vi.mocked(invoke).mockResolvedValue({ card: { name: "Dudu", achievements: 1, avatar: "https://x/a.png", avatarShape } });
    mount();
    await screen.findByRole("link", { name: "Perfil de Dudu" });
    expect(document.querySelector(".top-av")!.classList.contains("square")).toBe(square);
  },
);
