// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { Auth } from "./Auth";
import {
  getStoredSession,
  isOfflineBypass,
  saveSupabaseConfig,
} from "../lib/supabase";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => false,
}));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("faz login com Supabase e sincroniza nome local", async () => {
  saveSupabaseConfig({
    url: "https://demo.supabase.co",
    anonKey: "anon-key-test",
  });
  vi.mocked(fetch).mockResolvedValue(
    new Response(
      JSON.stringify({
        access_token: "tok-123",
        refresh_token: "ref-123",
        expires_in: 3600,
        user: {
          id: "u1",
          email: "isoft@orbit.gg",
          user_metadata: { username: "iSoft" },
        },
      }),
      { status: 200 },
    ),
  );
  const onDone = vi.fn();
  render(
    <MemoryRouter>
      <Auth onDone={onDone} />
    </MemoryRouter>,
  );

  fireEvent.change(screen.getByLabelText("E-mail"), {
    target: { value: "isoft@orbit.gg" },
  });
  fireEvent.change(screen.getByLabelText("Senha"), {
    target: { value: "segredo123" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Entrar no Orbit/ }));

  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(getStoredSession()?.user.username).toBe("iSoft");
  expect(invoke).toHaveBeenCalledWith("update_profile", {
    patch: { name: "iSoft" },
  });
});

it("valida senhas no cadastro e cadastra conta via Supabase", async () => {
  saveSupabaseConfig({
    url: "https://demo.supabase.co",
    anonKey: "anon-key-test",
  });
  vi.mocked(fetch).mockResolvedValue(
    new Response(
      JSON.stringify({
        user: { id: "u2", email: "novo@orbit.gg" },
      }),
      { status: 200 },
    ),
  );

  render(
    <MemoryRouter>
      <Auth />
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole("tab", { name: "Criar conta" }));
  fireEvent.change(screen.getByLabelText("Nome de usuário"), {
    target: { value: "Dudu" },
  });
  fireEvent.change(screen.getByLabelText("E-mail"), {
    target: { value: "novo@orbit.gg" },
  });
  fireEvent.change(screen.getByLabelText("Senha"), {
    target: { value: "123456" },
  });
  fireEvent.change(screen.getByLabelText("Confirmar senha"), {
    target: { value: "diferente" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
  expect(await screen.findByText("As senhas não coincidem.")).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Confirmar senha"), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
  expect(
    await screen.findByText(/Conta criada! Confira seu e-mail/),
  ).toBeTruthy();
});

it("exibe seleção da Steam após cadastro instantâneo e sincroniza", async () => {
  saveSupabaseConfig({
    url: "https://demo.supabase.co",
    anonKey: "anon-key-test",
  });
  vi.mocked(fetch).mockResolvedValue(
    new Response(
      JSON.stringify({
        access_token: "tok-new",
        refresh_token: "ref-new",
        expires_in: 3600,
        user: {
          id: "u3",
          email: "novo2@orbit.gg",
          user_metadata: { username: "iSoft" },
        },
      }),
      { status: 200 },
    ),
  );
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "detect_steam") {
      return {
        found: true,
        steamDir: "C:\\Program Files (x86)\\Steam",
        steamId: "76561198000000001",
        personaName: "iSoft",
        installedCount: 7,
        users: [
          {
            steamId: "76561198000000001",
            personaName: "iSoft",
            accountName: "ysoftzx",
            mostRecent: true,
            avatar: null,
          },
          {
            steamId: "76561198000000002",
            personaName: "Dudinha",
            accountName: "dudinha_018",
            mostRecent: false,
            avatar: null,
          },
        ],
      };
    }
    if (cmd === "get_settings") {
      return {
        theme: "dark",
        accent: "#8b5cf6",
        startScreen: "home",
        notifyCard: true,
        notifyWindows: true,
        notifySound: true,
        notifyPosition: "bottom-right",
        autostart: true,
        steamId: null,
        steamLocked: false,
      };
    }
    return undefined;
  });
  const onDone = vi.fn();
  render(
    <MemoryRouter>
      <Auth onDone={onDone} />
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole("tab", { name: "Criar conta" }));
  fireEvent.change(screen.getByLabelText("Nome de usuário"), {
    target: { value: "iSoft" },
  });
  fireEvent.change(screen.getByLabelText("E-mail"), {
    target: { value: "novo2@orbit.gg" },
  });
  fireEvent.change(screen.getByLabelText("Senha"), {
    target: { value: "123456" },
  });
  fireEvent.change(screen.getByLabelText("Confirmar senha"), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));

  await screen.findByText("Conectar plataformas");
  await screen.findByText(/2 contas encontradas/);
  await screen.findByText(/desvincular a conta nas Configurações/);
  fireEvent.click(screen.getByRole("radio", { name: /Dudinha/ }));
  fireEvent.click(
    screen.getByRole("button", {
      name: /Vincular conta principal e sincronizar/,
    }),
  );

  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { steamId: "76561198000000002", steamLocked: true },
    }),
  );
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("sync_now"));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
});

it("permite continuar sem conta no modo local", () => {
  const onDone = vi.fn();
  render(
    <MemoryRouter>
      <Auth onDone={onDone} />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText(/Continuar sem conta/));
  expect(isOfflineBypass()).toBe(true);
  expect(onDone).toHaveBeenCalled();
});
