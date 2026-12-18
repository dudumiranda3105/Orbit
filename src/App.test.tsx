// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  cleanup,
  act,
} from "@testing-library/react";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import App from "./App";
import { saveSupabaseConfig } from "./lib/supabase";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const settings = {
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

beforeEach(() => {
  Element.prototype.scrollTo = () => {};
  localStorage.clear();
  window.location.hash = "";
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "get_settings") return settings;
    if (cmd === "detect_steam")
      return {
        found: false,
        steamDir: null,
        steamId: null,
        personaName: null,
        installedCount: 0,
        users: [],
      };
    return undefined;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("sem projeto Supabase configurado abre direto no app, sem tela de login", async () => {
  localStorage.removeItem("orbit.supabase.config");
  vi.stubEnv("VITE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
  render(<App />);
  expect(await screen.findByRole("navigation")).toBeTruthy();
  expect(screen.queryByText(/Entrar no Orbit/)).toBeNull();
  expect(screen.queryByText(/Continuar sem conta/)).toBeNull();
});

it("com projeto configurado, o cadastro com sessão imediata mostra a configuração inicial", async () => {
  saveSupabaseConfig({ url: "https://demo.supabase.co", anonKey: "anon" });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: "tok",
          refresh_token: "ref",
          expires_in: 3600,
          user: { id: "u9", email: "n@orbit.gg", user_metadata: { username: "Nov" } },
        }),
        { status: 200 },
      ),
    ),
  );
  render(<App />);
  fireEvent.click(await screen.findByRole("tab", { name: "Criar conta" }));
  fireEvent.change(screen.getByLabelText("Nome de usuário"), {
    target: { value: "Nov" },
  });
  fireEvent.change(screen.getByLabelText("E-mail"), {
    target: { value: "n@orbit.gg" },
  });
  fireEvent.change(screen.getByLabelText("Senha"), {
    target: { value: "123456" },
  });
  fireEvent.change(screen.getByLabelText("Confirmar senha"), {
    target: { value: "123456" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
  });
  expect(await screen.findByText("Conectar plataformas")).toBeTruthy();
});

it("mostra aviso visível quando o perfil não sobe para a nuvem", async () => {
  render(<App />);
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent("orbit-cloud-error", { detail: "Falhou na nuvem." }),
    );
  });
  expect(await screen.findByText("Falhou na nuvem.")).toBeTruthy();
});
