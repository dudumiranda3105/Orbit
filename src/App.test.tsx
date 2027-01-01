// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  cleanup,
  act,
} from "@testing-library/react";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import App from "./App";
import { saveSupabaseConfig } from "./lib/services/supabase";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => false),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isMaximized: async () => false, onResized: async () => () => {} }),
}));

const settings = {
  accent: "#7b5cd6",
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
  // a tela ignora envios logo depois de trocar de passo: cada leitura do relógio anda 1 s
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
  fireEvent.click(await screen.findByRole("button", { name: "Criar conta" }));
  const answer = async (label: string, value: string) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    });
  };
  await answer("Nome de usuário", "Nov");
  await answer("E-mail", "n@orbit.gg");
  await answer("Senha", "123456");
  await answer("Repita a senha", "123456");
  expect(await screen.findByRole("heading", { name: "Qual é a sua foto?" })).toBeTruthy();
  clock.mockRestore();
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

it("abrir Configurações no meio de uma sincronização já mostra o andamento", async () => {
  vi.stubEnv("VITE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
  const heard: ((e: { payload: unknown }) => void)[] = [];
  vi.mocked(listen).mockImplementation(async (name, cb) => {
    if (name === "sync-progress") heard.push(cb as (typeof heard)[number]);
    return () => {};
  });
  vi.mocked(isTauri).mockReturnValue(true);
  render(<App />);
  await screen.findByRole("navigation");
  const emit = (phase: string) =>
    act(async () => heard.forEach((cb) => cb({ payload: { phase, done: 1, total: 4, error: null } })));
  await emit("folders");
  await act(async () => {
    window.location.hash = "#/configuracoes";
  });
  expect(await screen.findByRole("progressbar")).toBeTruthy();
  await emit("idle");
  expect(screen.queryByRole("progressbar")).toBeNull();
  vi.mocked(isTauri).mockReturnValue(false);
});
