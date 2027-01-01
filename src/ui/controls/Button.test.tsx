// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { it, expect, vi, afterEach } from "vitest";
import { Button, buttonClass } from "./Button";
import { Card } from "../surfaces/Card";
afterEach(cleanup);

it("monta as classes de cada variante e tamanho", () => {
  expect(buttonClass()).toBe("btn soft");
  expect(buttonClass({ variant: "accent", size: "sm" })).toBe("btn acc sm");
  expect(buttonClass({ variant: "glass", iconOnly: true })).toBe("btn glass icon-only");
  expect(buttonClass({ size: "sm", className: "sp" })).toBe("btn soft sm sp");
});

it("usa type button por padrão e aceita submit", () => {
  render(
    <>
      <Button>a</Button>
      <Button type="submit">b</Button>
    </>,
  );
  expect(screen.getByText("a").getAttribute("type")).toBe("button");
  expect(screen.getByText("b").getAttribute("type")).toBe("submit");
});

it("repassa clique e disabled", () => {
  const click = vi.fn();
  render(
    <>
      <Button onClick={click}>a</Button>
      <Button onClick={click} disabled>
        b
      </Button>
    </>,
  );
  fireEvent.click(screen.getByText("a"));
  fireEvent.click(screen.getByText("b"));
  expect(click).toHaveBeenCalledTimes(1);
  expect((screen.getByText("b") as HTMLButtonElement).disabled).toBe(true);
});

it("Card renderiza o elemento pedido com a className extra", () => {
  render(
    <Card as="section" id="x" className="sec">
      c
    </Card>,
  );
  const card = screen.getByText("c");
  expect(card.tagName).toBe("SECTION");
  expect(card.id).toBe("x");
  expect(card.className).toBe("card sec");
});

it("aceita as variantes de perigo", () => {
  expect(buttonClass({ variant: "danger" })).toBe("btn danger");
  expect(buttonClass({ variant: "danger-solid", size: "sm" })).toBe("btn danger-solid sm");
});

it("desenha o céu decorativo depois do conteúdo, sem mudar o nome acessível", () => {
  render(<Button>Salvar</Button>);
  const sky = screen.getByRole("button", { name: "Salvar" }).lastElementChild!;
  expect(sky.className).toBe("btn-sky");
  expect(sky.getAttribute("aria-hidden")).toBe("true");
  expect(sky.querySelectorAll(".btn-line")).toHaveLength(10);
  expect(sky.querySelector(".btn-stars")!.getAttribute("d")!.match(/M/g)).toHaveLength(10);
});

it("usa só os quatro cantos no botão de ícone", () => {
  render(<Button iconOnly aria-label="Mais">+</Button>);
  const sky = screen.getByRole("button", { name: "Mais" }).querySelector(".btn-sky")!;
  expect(sky.querySelectorAll(".btn-line")).toHaveLength(4);
  expect(sky.querySelector(".btn-stars")!.getAttribute("d")!.match(/M/g)).toHaveLength(4);
});
