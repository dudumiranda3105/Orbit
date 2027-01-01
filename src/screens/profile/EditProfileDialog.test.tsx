// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { saveCloudProfile } from "../../lib/services/supabase";
import type { GameCard, ProfileView } from "../../lib/services/api";
import { EditProfileDialog } from "./EditProfileDialog";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("../../lib/services/supabase", () => ({
  saveCloudProfile: vi.fn(),
  syncOrbitAvatarToDiscord: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(saveCloudProfile).mockResolvedValue({ ok: true });
  vi.mocked(invoke).mockImplementation(async (cmd, args) =>
    cmd === "pick_image" ? `https://x/${(args as { target: string }).target}.png` : undefined,
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const game = (id: number, name = "Jogo " + id) =>
  ({ id, name, cover: `https://x/${id}.jpg`, sources: ["steam"] }) as unknown as GameCard;

function mount(profile: Partial<ProfileView> = {}, games = [game(1), game(2), game(3)]) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(
    <EditProfileDialog
      profile={{ name: "iSoft", bio: "oi", avatar: null, banner: null, favorites: [], ...profile } as ProfileView}
      games={games}
      onClose={onClose}
      onSaved={onSaved}
    />,
  );
  return { onClose, onSaved };
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const save = () => fireEvent.click(button("Salvar alterações"));
const patch = () =>
  (vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === "update_profile")![1] as { patch: object }).patch;

it("troca o formato pelas setas, muda o cartão na hora e salva", async () => {
  const { onSaved } = mount();
  const round = screen.getByRole("radio", { name: "Redonda" });
  const square = screen.getByRole("radio", { name: "Quadrada" });
  expect(round.getAttribute("aria-checked")).toBe("true");
  expect(square.tabIndex).toBe(-1);
  fireEvent.keyDown(round, { key: "ArrowRight" });
  expect(square.getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(square);
  expect(document.querySelector(".epf-card.square")).toBeTruthy();
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(patch()).toMatchObject({ avatarShape: "square", name: "iSoft" });
});

it("troca o banner e a foto pelos próprios botões", async () => {
  mount();
  expect(screen.queryByRole("button", { name: /Escolher/ })).toBeNull();
  expect(screen.getByText("Recomendado: 1800 x 600 px")).toBeTruthy();
  fireEvent.click(button("Trocar banner"));
  await waitFor(() =>
    expect(button("Trocar banner").querySelector("img")?.getAttribute("src")).toBe("https://x/banner.png"),
  );
  fireEvent.click(button("Trocar foto"));
  await waitFor(() =>
    expect(button("Trocar foto").querySelector("img")?.getAttribute("src")).toBe("https://x/avatar.png"),
  );
  save();
  await waitFor(() =>
    expect(patch()).toMatchObject({ banner: "https://x/banner.png", avatar: "https://x/avatar.png", avatarShape: "round" }),
  );
});

it("escolhe, filtra e remove favoritos", async () => {
  const { onSaved } = mount({ favorites: [game(1)] });
  fireEvent.click(button("Remover favorito 1"));
  expect(screen.queryByRole("button", { name: "Remover favorito 1" })).toBeNull();
  fireEvent.click(button("Favorito posição 2"));
  fireEvent.change(screen.getByRole("textbox", { name: "Filtrar seus jogos" }), { target: { value: "jogo 3" } });
  expect(screen.queryByRole("button", { name: "Jogo 2" })).toBeNull();
  fireEvent.click(button("Jogo 3"));
  expect(document.querySelectorAll(".epf-card-favs img")).toHaveLength(1);
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(invoke).toHaveBeenCalledWith("update_game", { id: 1, patch: { favoriteRank: null } });
  expect(invoke).toHaveBeenCalledWith("update_game", { id: 3, patch: { favoriteRank: 2 } });
});

it("mostra 60 jogos e soma ao rolar; capas preguiçosas", () => {
  mount({}, Array.from({ length: 700 }, (_, i) => game(i + 1)));
  fireEvent.click(button("Favorito posição 1"));
  const list = document.querySelector(".epf-grid")!;
  expect(list.children).toHaveLength(60);
  expect(list.querySelector("img")!.getAttribute("loading")).toBe("lazy");
  fireEvent.scroll(list);
  expect(list.children).toHaveLength(120);
});

it("sem jogos some a seção de favoritos", () => {
  mount({}, []);
  expect(screen.queryByText("Jogos favoritos")).toBeNull();
});

it("com erro continua aberto e mostra o motivo", async () => {
  vi.mocked(saveCloudProfile).mockResolvedValue({ ok: false, error: "Nuvem fora do ar." });
  const { onSaved, onClose } = mount();
  save();
  expect((await screen.findByRole("alert")).textContent).toBe("Nuvem fora do ar.");
  expect(onSaved).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it("salvando não fecha", () => {
  vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
  const { onClose } = mount();
  save();
  for (const name of ["Fechar", "Cancelar", "Trocar banner", "Trocar foto"])
    expect(button(name).disabled).toBe(true);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
});

it("escolher um favorito sem busca não volta a lista ao início nem perde o foco", () => {
  mount({}, Array.from({ length: 200 }, (_, i) => game(i + 1)));
  fireEvent.click(button("Favorito posição 1"));
  const list = () => document.querySelector(".epf-grid")!;
  fireEvent.scroll(list());
  const before = list();
  const pick = button("Jogo 100");
  pick.focus();
  fireEvent.click(pick);
  expect(list()).toBe(before);
  expect(list().children).toHaveLength(120);
  expect(document.activeElement).toBe(pick);
});

it("o foco vai para a busca, ou para a posição quando a lista fecha", () => {
  mount({ favorites: [game(1)] });
  fireEvent.click(button("Favorito posição 2"));
  const search = screen.getByRole("textbox", { name: "Filtrar seus jogos" });
  fireEvent.change(search, { target: { value: "jogo 3" } });
  button("Jogo 3").focus();
  fireEvent.click(button("Jogo 3"));
  expect(document.activeElement).toBe(search);
  button("Remover favorito 1").focus();
  fireEvent.click(button("Remover favorito 1"));
  expect(document.activeElement).toBe(button("Favorito posição 1"));
  fireEvent.click(button("Favorito posição 5"));
  fireEvent.click(button("Jogo 2"));
  expect(document.activeElement).toBe(button("Favorito posição 5"));
});
