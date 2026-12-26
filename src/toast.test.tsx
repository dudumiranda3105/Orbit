// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toast, type ToastAchievement } from "./toast";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => "asset://" + path,
  isTauri: () => false,
}));

afterEach(cleanup);

const baseAch: ToastAchievement = {
  id: 1,
  gameId: 526870,
  apiName: "EFFICIENT",
  gameName: "Satisfactory",
  name: "Efficient pioneering",
  description: "",
  icon: null,
  iconGray: null,
  unlockedAt: 1,
  origin: "steam",
  globalPct: 9.7,
  gameUnlocked: 26,
  gameTotal: 44,
};

describe("Toast", () => {
  it("mostra nome, jogo, contagem, raridade e o horizonte de estrelas", () => {
    const { container } = render(<Toast ach={baseAch} />);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText("Efficient pioneering")).toBeTruthy();
    expect(screen.getByText("Satisfactory")).toBeTruthy();
    expect(screen.getByText("26 de 44, faltam 18")).toBeTruthy();
    expect(screen.getByText("9,7% dos jogadores")).toBeTruthy();
    expect(container.querySelectorAll("circle")).toHaveLength(26);
    expect(container.querySelectorAll("circle.on")).toHaveLength(14);
    expect(container.querySelectorAll("circle.new")).toHaveLength(1);
    expect(container.querySelector(".toast-comet")).not.toBeNull();
  });

  it("mostra a porcentagem em emulador e some sem raridade", () => {
    const { rerender } = render(
      <Toast ach={{ ...baseAch, origin: "emu", gameUnlocked: 5, gameTotal: 6 }} />,
    );
    expect(screen.getByText("9,7% dos jogadores")).toBeTruthy();
    expect(screen.getByText("5 de 6, falta 1")).toBeTruthy();
    rerender(<Toast ach={{ ...baseAch, globalPct: null }} />);
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("fecha a órbita na última conquista", () => {
    const { container } = render(<Toast ach={{ ...baseAch, gameUnlocked: 44 }} />);
    expect(screen.getByText("44 de 44, órbita fechada")).toBeTruthy();
    expect(container.querySelector(".toast")!.classList.contains("full")).toBe(true);
  });

  it("no agrupado e sem total o horizonte é decorativo e não há números", () => {
    const grouped = {
      ...baseAch,
      id: -1,
      name: "7 conquistas desbloqueadas",
      origin: null,
    };
    for (const ach of [grouped, { ...baseAch, gameTotal: 0 }]) {
      const { container, unmount } = render(<Toast ach={ach} />);
      expect(screen.getByText(ach.name)).toBeTruthy();
      expect(container.querySelector(".toast-foot")).toBeNull();
      expect(container.querySelector("circle.on, circle.new, .toast-comet")).toBeNull();
      expect(container.querySelectorAll("circle")).toHaveLength(26);
      unmount();
    }
  });

  it("usa troféu sem ícone ou com ícone quebrado", () => {
    const { container, unmount } = render(<Toast ach={baseAch} />);
    expect(container.querySelector(".toast-noicon svg")).not.toBeNull();
    unmount();
    const broken = render(<Toast ach={{ ...baseAch, icon: "C:\\icone.png" }} />).container;
    const img = broken.querySelector<HTMLImageElement>(".toast-icon > img")!;
    expect(img.getAttribute("src")).toBe("asset://C:\\icone.png");
    fireEvent.error(img);
    expect(broken.querySelector(".toast-icon > img")).toBeNull();
    expect(broken.querySelector(".toast-noicon svg")).not.toBeNull();
  });

  it("põe a arte do jogo no topo e a tira se não vier ou quebrar", () => {
    const { container, unmount } = render(<Toast ach={baseAch} />);
    expect(container.querySelector(".toast-art")).toBeNull();
    unmount();
    const web = render(<Toast ach={baseAch} hero="https://exemplo/hero.jpg" />).container;
    const art = web.querySelector<HTMLImageElement>(".toast-art")!;
    expect(art.getAttribute("src")).toBe("https://exemplo/hero.jpg");
    fireEvent.error(art);
    expect(web.querySelector(".toast-art")).toBeNull();
    cleanup();
    const local = render(<Toast ach={baseAch} hero="D:\arte.jpg" />).container;
    expect(local.querySelector(".toast-art")!.getAttribute("src")).toBe("asset://D:\\arte.jpg");
  });
});
