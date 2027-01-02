// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { SkyDialog } from "./SkyDialog";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (Element.prototype as { animate?: unknown }).animate;
});

const open = (props: { busy?: boolean; small?: boolean } = {}) => {
  const onClose = vi.fn();
  const view = render(
    <SkyDialog labelledBy="t" onClose={onClose} {...props}>
      {(close) => (
        <>
          <h2 id="t">Título</h2>
          <button data-autofocus onClick={close}>
            Cancelar
          </button>
        </>
      )}
    </SkyDialog>,
  );
  return { onClose, view, dialog: screen.getByRole("dialog") };
};

it("fecha pelo X, pelo Esc e clicando fora, com o foco inicial pedido", () => {
  const { onClose, dialog } = open();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancelar" }));
  fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
  fireEvent.keyDown(dialog, { key: "Escape" });
  fireEvent.click(dialog);
  expect(onClose).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByRole("heading"));
  expect(onClose).toHaveBeenCalledTimes(3);
});

it("ocupado não fecha", () => {
  const { onClose, dialog } = open({ busy: true });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Fechar" }).disabled).toBe(true);
  fireEvent.keyDown(dialog, { key: "Escape" });
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  fireEvent.click(dialog);
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(onClose).not.toHaveBeenCalled();
});

it("a faixa pequena não tem o X", () => {
  open({ small: true });
  expect(screen.queryByRole("button", { name: "Fechar" })).toBeNull();
});

it("com animação chama onClose uma vez no fim, e nunca depois de desmontar", () => {
  vi.useFakeTimers();
  Element.prototype.animate = vi.fn();
  const first = open();
  fireEvent.keyDown(first.dialog, { key: "Escape" });
  fireEvent.keyDown(first.dialog, { key: "Escape" });
  expect(first.onClose).not.toHaveBeenCalled();
  act(() => void vi.advanceTimersByTime(300));
  expect(first.onClose).toHaveBeenCalledTimes(1);
  first.view.unmount();
  const second = open();
  fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
  second.view.unmount();
  act(() => void vi.advanceTimersByTime(300));
  expect(second.onClose).not.toHaveBeenCalled();
});

it("devolve o foco a quem abriu", () => {
  const opener = document.body.appendChild(document.createElement("button"));
  opener.focus();
  const { view } = open();
  expect(document.activeElement).not.toBe(opener);
  view.unmount();
  expect(document.activeElement).toBe(opener);
  opener.remove();
});

/** O fechar que o navegador faz sozinho (o jsdom não tem showModal nem close). */
const nativeClose = (dialog: HTMLElement) => {
  (dialog as HTMLDialogElement).open = false;
  fireEvent(dialog, new Event("close"));
};

it("fechado pelo navegador enquanto ocupado, reabre", () => {
  const { onClose, dialog } = open({ busy: true });
  nativeClose(dialog);
  expect((dialog as HTMLDialogElement).open).toBe(true);
  expect(onClose).not.toHaveBeenCalled();
});

it("fechado pelo navegador sem estar ocupado, chama onClose uma vez", () => {
  const { onClose, dialog } = open();
  nativeClose(dialog);
  fireEvent(dialog, new Event("close"));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("cancel seguido do close nativo chama onClose uma vez", () => {
  const { onClose, dialog } = open();
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  nativeClose(dialog);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("desmontar e o StrictMode não contam como fechar", async () => {
  const proto = HTMLDialogElement.prototype as { close?: () => void };
  const original = proto.close;
  proto.close = function (this: HTMLDialogElement) {
    this.open = false;
    queueMicrotask(() => this.dispatchEvent(new Event("close")));
  };
  const onClose = vi.fn();
  const view = render(
    <StrictMode>
      <SkyDialog labelledBy="t" onClose={onClose}>
        <h2 id="t">Título</h2>
      </SkyDialog>
    </StrictMode>,
  );
  await act(async () => {});
  view.unmount();
  await act(async () => {});
  expect(onClose).not.toHaveBeenCalled();
  proto.close = original;
});

it("traz o foco de volta quando ele cai no body", () => {
  const tree = (gone: boolean, busy: boolean) => (
    <SkyDialog labelledBy="t" busy={busy} onClose={() => {}}>
      <h2 id="t">Título</h2>
      {!gone && <button>Remover</button>}
      <button disabled={busy}>Salvar</button>
    </SkyDialog>
  );
  const view = render(tree(false, false));
  const dialog = screen.getByRole("dialog");
  screen.getByRole("button", { name: "Remover" }).focus();
  view.rerender(tree(true, false));
  expect(document.activeElement).toBe(dialog);
  screen.getByRole("button", { name: "Salvar" }).focus();
  view.rerender(tree(true, true));
  expect(document.activeElement).toBe(dialog);
});
