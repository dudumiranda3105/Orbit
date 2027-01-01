// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ConfirmDialog } from "./ConfirmDialog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
afterEach(cleanup);

const mount = (busy = false) => {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ConfirmDialog
        title="Remover esta pasta?"
        text="Nada é apagado."
        confirmLabel="Remover"
        icon={<span data-testid="alvo" />}
        busy={busy}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    </QueryClientProvider>,
  );
  return { onConfirm, onClose };
};

it("começa no Cancelar e confirma uma vez, sem fechar sozinho", () => {
  const { onConfirm, onClose } = mount();
  expect(screen.getByRole("dialog", { name: "Remover esta pasta?" })).toBeTruthy();
  expect(screen.getByText("Nada é apagado.")).toBeTruthy();
  expect(screen.getByTestId("alvo")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancelar" }));
  fireEvent.click(screen.getByRole("button", { name: "Remover" }));
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("mostra a foto no formato escolhido", async () => {
  vi.mocked(invoke).mockResolvedValue({ card: { name: "Dudu", avatar: "https://x/a.png", avatarShape: "square" } });
  mount();
  await vi.waitFor(() => expect(document.querySelector(".confirm-face.square img")).toBeTruthy());
});

it("sem foto mostra a inicial, e ocupado trava os dois botões", async () => {
  vi.mocked(invoke).mockResolvedValue({ card: { name: "Dudu", avatar: null } });
  mount(true);
  expect(await screen.findByText("D")).toBeTruthy();
  for (const name of ["Cancelar", "Remover"])
    expect(screen.getByRole<HTMLButtonElement>("button", { name }).disabled).toBe(true);
});
