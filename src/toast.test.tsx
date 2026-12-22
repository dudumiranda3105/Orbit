// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Toast, type ToastAchievement } from "./toast";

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
  gameUnlocked: 27,
  gameTotal: 44,
};

describe("Toast", () => {
  it("exibe conquista Steam com percentual, régua de progresso e contagem", () => {
    const { container } = render(<Toast ach={baseAch} />);

    expect(screen.getByText("Conquista desbloqueada")).toBeTruthy();
    expect(screen.getByText("Efficient pioneering")).toBeTruthy();
    expect(screen.getByText("Satisfactory")).toBeTruthy();
    expect(screen.getByText("9,7%")).toBeTruthy();
    expect(screen.getByText("dos jogadores")).toBeTruthy();
    expect(screen.getByText("27 de 44 neste jogo")).toBeTruthy();
    expect(screen.getByText("faltam 17")).toBeTruthy();

    const ticks = container.querySelectorAll(".bar i");
    expect(ticks.length).toBe(44);
    expect(container.querySelectorAll(".bar i.on").length).toBe(26);
    expect(container.querySelectorAll(".bar i.new").length).toBe(1);
    expect(ticks[26].classList.contains("new")).toBe(true);
  });

  it("deixa o lado direito vazio quando é emulador ou sem globalPct", () => {
    const { container, rerender } = render(
      <Toast
        ach={{
          ...baseAch,
          origin: "emu",
          globalPct: null,
          gameUnlocked: 5,
          gameTotal: 6,
        }}
      />,
    );

    expect(container.querySelector(".rar")).toBeNull();
    expect(screen.queryByText("dos jogadores")).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.getByText("5 de 6 neste jogo")).toBeTruthy();
    expect(screen.getByText("falta 1")).toBeTruthy();

    rerender(
      <Toast ach={{ ...baseAch, origin: "steam", globalPct: null }} />,
    );
    expect(container.querySelector(".rar")).toBeNull();
  });

  it("mostra Órbita fechada ao desbloquear a última conquista do jogo", () => {
    const { container } = render(
      <Toast ach={{ ...baseAch, gameUnlocked: 44, gameTotal: 44 }} />,
    );

    expect(screen.getByText("44 de 44 neste jogo")).toBeTruthy();
    const done = screen.getByText("Órbita fechada");
    expect(done.classList.contains("done")).toBe(true);
    expect(container.querySelectorAll(".bar i.on").length).toBe(43);
    expect(container.querySelectorAll(".bar i.new").length).toBe(1);
  });

  it("limita a régua a 60 tracinhos mantendo proporção e último como .new", () => {
    const { container } = render(
      <Toast ach={{ ...baseAch, gameUnlocked: 60, gameTotal: 120 }} />,
    );

    const ticks = container.querySelectorAll(".bar i");
    expect(ticks.length).toBe(60);
    expect(container.querySelectorAll(".bar i.on").length).toBe(29);
    expect(container.querySelectorAll(".bar i.new").length).toBe(1);
    expect(ticks[29].classList.contains("new")).toBe(true);
  });

  it("aviso agrupado não mostra rótulo de conquista, raridade nem régua", () => {
    const { container } = render(
      <Toast
        ach={{
          id: -1,
          gameId: 0,
          apiName: "",
          gameName: "Orbit",
          name: "7 conquistas desbloqueadas",
          description: "",
          icon: null,
          iconGray: null,
          unlockedAt: 1,
          origin: null,
          globalPct: null,
        }}
      />,
    );

    expect(screen.getByText("7 conquistas desbloqueadas")).toBeTruthy();
    expect(screen.getByText("Orbit")).toBeTruthy();
    expect(screen.queryByText("Conquista desbloqueada")).toBeNull();
    expect(container.querySelector(".rar")).toBeNull();
    expect(container.querySelector(".bar")).toBeNull();
  });
});
