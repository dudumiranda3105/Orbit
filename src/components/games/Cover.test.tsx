// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { FamilyOwner, GameCard } from "../../lib/services/api";
import { Cover } from "./Cover";
import { isAlsoMine, splitCrew } from "./CoverCrew";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));

afterEach(cleanup);

function makeGame(overrides: Partial<GameCard> = {}): GameCard {
  return {
    id: 1,
    name: "Satisfactory",
    sources: ["steam"],
    installed: true,
    hidden: false,
    cover: "https://example.com/cover.jpg",
    minutes: 13800,
    unlocked: 26,
    total: 44,
    complete: false,
    lastPlayed: null,
    ...overrides,
  };
}

const owners = (n: number): FamilyOwner[] =>
  Array.from({ length: n }, (_, i) => ({
    steamId: String(i + 1),
    name: `Pessoa ${i + 1}`,
    avatar: `https://example.com/${i + 1}.jpg`,
  }));

function renderCover(
  overrides: Partial<GameCard> = {},
  props: { onSelectOwner?: (id: string) => void; ownSteamId?: string | null } = {},
) {
  return render(
    <MemoryRouter>
      <Cover game={makeGame(overrides)} {...props} />
    </MemoryRouter>,
  );
}

const progress = (c: HTMLElement) => c.querySelectorAll(".hc-progress");

describe("Cover", () => {
  it("em 0% mostra só a linha de base, a contagem e as horas", () => {
    const { container } = renderCover({ unlocked: 0, total: 20, minutes: 120 });
    expect(screen.getByText("0/20")).toBeTruthy();
    expect(screen.getByText("2 h")).toBeTruthy();
    expect(container.querySelector(".hc-base")).toBeTruthy();
    expect(progress(container)).toHaveLength(0);
    expect(container.querySelector(".hc-dot")).toBeNull();
    expect(container.querySelector("svg.hc-horizon")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("parcial acende o horizonte até a fração e põe o ponto na ponta", () => {
    const { container } = renderCover({ unlocked: 26, total: 44 });
    expect(screen.getByText("26/44")).toBeTruthy();
    expect(screen.getByText("230 h")).toBeTruthy();
    expect(progress(container)).toHaveLength(2);
    expect(progress(container)[0].getAttribute("stroke-dasharray")).toBe(`${(26 / 44) * 100} 101`);
    expect(Number(container.querySelector(".hc-dot")?.getAttribute("cx"))).toBeCloseTo(162 * (26 / 44));
  });

  it("em 100% acende o horizonte inteiro e diz Órbita fechada", () => {
    const { container } = renderCover({ unlocked: 44, total: 44, complete: true });
    expect(screen.getByText("Órbita fechada").classList.contains("full")).toBe(true);
    expect(screen.queryByText("44/44")).toBeNull();
    expect(progress(container)[0].getAttribute("stroke-dasharray")).toBe("100 101");
    expect(container.querySelector(".hc-dot")).toBeNull();
    expect(container.querySelector(".horizon-card.is-full")).toBeTruthy();
    expect(container.querySelector(".horizon-rim")).toBeNull();
  });

  it("sem conquistas mostra só a linha de base e as horas", () => {
    const { container } = renderCover({ unlocked: 0, total: 0, minutes: 600 });
    expect(screen.getByText("10 h")).toBeTruthy();
    expect(container.querySelector(".hc-base")).toBeTruthy();
    expect(progress(container)).toHaveLength(0);
    expect(screen.queryByText("0/0")).toBeNull();
    expect(screen.queryByText("Órbita fechada")).toBeNull();
  });

  it("marca o não instalado com ícone nomeado, sem faixa", () => {
    const { container } = renderCover({ installed: false, steamAppid: 10 });
    expect(container.querySelector(".horizon-card.uninstalled")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Não instalado" }).getAttribute("title")).toBe("Não instalado");
    expect(screen.queryByText("Não instalado")).toBeNull();
    expect(screen.getByRole("button", { name: "Instalar Satisfactory" })).toBeTruthy();
  });

  it("mantém nome como link, ações, selo de finalizado e menu de contexto", () => {
    const { container } = renderCover({ finished: true });
    const name = screen.getByRole("link", { name: "Satisfactory" });
    expect(name.getAttribute("title")).toBe("Satisfactory");
    expect(screen.getByRole("link", { name: "Abrir Satisfactory" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Jogar Satisfactory" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Opções de Satisfactory" })).toBeTruthy();
    expect(screen.getByLabelText("Finalizado")).toBeTruthy();
    fireEvent.contextMenu(container.querySelector("article")!);
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("tenta a próxima capa quando a imagem falha e oferece escolher ao acabar", () => {
    const { container } = renderCover({ steamAppid: 10 });
    const img = () => container.querySelector<HTMLImageElement>(".hc-art img");
    const first = img()!.getAttribute("src");
    fireEvent.error(img()!);
    expect(img()!.getAttribute("src")).not.toBe(first);
    for (let i = 0; i < 4; i++) fireEvent.error(img()!);
    expect(screen.getByText("Sem capa, escolher imagem")).toBeTruthy();
  });
});

describe("Menu do card", () => {
  const open = (overrides: Partial<GameCard> = {}, onChange = vi.fn()) => {
    const outer = { click: vi.fn(), context: vi.fn() };
    const view = render(
      <MemoryRouter>
        <div onClick={outer.click} onContextMenu={outer.context}>
          <Cover game={makeGame(overrides)} onChange={onChange} />
        </div>
      </MemoryRouter>,
    );
    fireEvent.contextMenu(view.container.querySelector("article")!, { clientX: 5000, clientY: 5000 });
    outer.context.mockClear();
    return { ...view, outer, onChange, menu: screen.getByRole("menu") };
  };

  it("fica no document.body, fora do card", () => {
    const { container, menu } = open();
    expect(menu.parentElement).toBe(document.body);
    expect(container.contains(menu)).toBe(false);
  });

  it("os eventos do menu não sobem para quem está em volta", () => {
    const { menu, outer } = open();
    fireEvent.click(menu);
    expect(fireEvent.contextMenu(menu)).toBe(false);
    expect(outer.click).not.toHaveBeenCalled();
    expect(outer.context).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBe(menu);
  });

  it("as ações funcionam e fecham o menu", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    const { onChange } = open();
    fireEvent.click(screen.getByRole("menuitem", { name: "Esconder" }));
    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith("update_game", { id: 1, patch: { hidden: true } });
  });

  it("fecha com Esc, devolvendo o foco, e com clique fora", () => {
    renderCover();
    const more = screen.getByRole("button", { name: "Opções de Satisfactory" });
    more.focus();
    fireEvent.click(more);
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Jogar" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);
    fireEvent.click(more);
    fireEvent.mouseDown(screen.getByRole("menu"));
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  const byKeyboard = (focus = vi.spyOn(HTMLElement.prototype, "focus")) => {
    renderCover();
    const more = screen.getByRole("button", { name: "Opções de Satisfactory" });
    more.focus();
    fireEvent.click(more);
    return { more, focus };
  };

  it("foca o primeiro item sem rolar a página", () => {
    const { focus } = byKeyboard();
    const item = screen.getByRole("menuitem", { name: "Jogar" });
    expect(document.activeElement).toBe(item);
    expect(focus.mock.contexts[focus.mock.contexts.length - 1]).toBe(item);
    expect(focus.mock.lastCall).toEqual([{ preventScroll: true }]);
    focus.mockRestore();
  });

  it.each([
    ["rolagem", () => fireEvent.scroll(document.querySelector(".hc-art")!)],
    ["redimensionar", () => fireEvent(window, new Event("resize"))],
  ])("fecha com %s e devolve o foco sem rolar", (_, act) => {
    const { more, focus } = byKeyboard();
    act();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(focus.mock.lastCall).toEqual([{ preventScroll: true }]);
    focus.mockRestore();
  });

  it("uma ação devolve o foco a quem abriu", () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    const { more, focus } = byKeyboard();
    fireEvent.click(screen.getByRole("menuitem", { name: "Jogar" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);
    focus.mockRestore();
  });

  it("Tab fecha e devolve o foco", () => {
    const { more, focus } = byKeyboard();
    expect(fireEvent.keyDown(document.activeElement!, { key: "Tab" })).toBe(false);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);
    focus.mockRestore();
  });

  it("não sai da janela perto da borda direita e de baixo", () => {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 200 });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 180 });
    try {
      const { menu } = open();
      expect(menu.style.left).toBe(window.innerWidth - 208 + "px");
      expect(menu.style.top).toBe(window.innerHeight - 188 + "px");
    } finally {
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetWidth;
      delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetHeight;
    }
  });

  it("marca o card sem capa para o botão não cobrir o texto", () => {
    const { container } = renderCover({ cover: null, sources: ["folder"] });
    expect(container.querySelector(".horizon-card.no-cover")).toBeTruthy();
  });
});

describe("Família no card", () => {
  const photos = (c: HTMLElement) => c.querySelectorAll(".hc-crew img");

  it("mostra 1 pessoa sem onSelectOwner como elemento não clicável com nome", () => {
    const { container } = renderCover({ sharedBy: owners(1) });
    expect(photos(container)).toHaveLength(1);
    expect(screen.getByRole("img", { name: "Pessoa 1" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Filtrar jogos/ })).toBeNull();
  });

  it("mostra 5 pessoas sem +N", () => {
    const { container } = renderCover({ sharedBy: owners(5) });
    expect(photos(container)).toHaveLength(5);
    expect(screen.queryByText(/^\+/)).toBeNull();
  });

  it("com 6 ou mais mostra 3 e +N com os nomes restantes", () => {
    const { container } = renderCover({ sharedBy: owners(6) });
    expect(photos(container)).toHaveLength(3);
    const more = screen.getByText("+3");
    expect(more.getAttribute("aria-label")).toBe("Pessoa 4, Pessoa 5, Pessoa 6");
    expect(more.getAttribute("title")).toBe("Pessoa 4, Pessoa 5, Pessoa 6");
  });

  it("não mostra a linha quando o jogo também é meu", () => {
    const { container } = renderCover({ sharedBy: owners(2) }, { ownSteamId: "2" });
    expect(container.querySelector(".hc-crew")).toBeNull();
  });

  it("clicar na foto filtra sem navegar", () => {
    const select = vi.fn();
    renderCover({ sharedBy: owners(2) }, { onSelectOwner: select });
    const button = screen.getByRole("button", { name: "Filtrar jogos de Pessoa 2" });
    expect(fireEvent.click(button)).toBe(false);
    expect(select).toHaveBeenCalledWith("2");
  });

  it("foto que falha ou nula vira a inicial", () => {
    const { container } = renderCover({
      sharedBy: [owners(1)[0], { steamId: "9", name: "zeca", avatar: null }],
    });
    expect(screen.getByText("Z")).toBeTruthy();
    fireEvent.error(container.querySelector(".hc-crew img")!);
    expect(photos(container)).toHaveLength(0);
    expect(screen.getByText("P")).toBeTruthy();
  });

  it("regras puras", () => {
    expect(isAlsoMine(owners(2), "1")).toBe(true);
    expect(isAlsoMine(owners(2), "7")).toBe(false);
    expect(isAlsoMine(owners(2), null)).toBe(false);
    expect(isAlsoMine(undefined, "1")).toBe(false);
    expect(splitCrew(owners(5)).visible).toHaveLength(5);
    expect(splitCrew(owners(5)).rest).toHaveLength(0);
    expect(splitCrew(owners(7)).visible).toHaveLength(3);
    expect(splitCrew(owners(7)).rest).toHaveLength(4);
  });
});
