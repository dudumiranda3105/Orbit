// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  act,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { it, expect, vi, afterEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { Settings } from "./Settings";
import { syncOrbitAvatarToDiscord } from "../lib/supabase";
import type {
  AccountStatus,
  Folder,
  Settings as SettingsData,
  SyncProgress,
  SteamSyncResult,
} from "../lib/api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("../lib/supabase", async (original) => ({
  ...(await original<typeof import("../lib/supabase")>()),
  syncOrbitAvatarToDiscord: vi.fn(async () => {}),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  document.documentElement.style.removeProperty("--accent");
});

const defaultSettings: SettingsData = {
  theme: "dark",
  accent: "#7b5cd6",
  startScreen: "home",
  notifyCard: true,
  notifyWindows: true,
  notifySound: true,
  notifyPosition: "bottom-right",
  autostart: true,
  steamId: "76561198000000001",
};

it("avisa quando a varredura da Steam é enfileirada pela trava", async () => {
  setup({ syncResult: { status: "queued", retry_at: 1_900_000_000 } });
  fireEvent.click(screen.getByRole("button", { name: "Sincronizar agora" }));
  expect(await screen.findByText(/varredura completa na fila/i)).toBeTruthy();
});

const defaultAccounts: AccountStatus[] = [
  {
    kind: "steam",
    state: "connected",
    detail: "Conectado como iSoft, 31 jogos",
    count: 31,
  },
  { kind: "epic", state: "found", detail: "8 jogos", count: 8 },
  {
    kind: "gog",
    state: "not_found",
    detail: "Não encontrado neste PC",
    count: null,
  },
  {
    kind: "steamgriddb",
    state: "missing_key",
    detail: "Informe a chave do SteamGridDB",
    count: null,
  },
];

const defaultFolders: Folder[] = [
  {
    id: 1,
    kind: "games",
    path: "D:\\Jogos",
    enabled: true,
    summary: "12 jogos",
  },
  {
    id: 2,
    kind: "achievements",
    path: "D:\\Conquistas",
    enabled: true,
    summary: "2 arquivos",
  },
];

function setup(opts?: {
  settings?: Partial<SettingsData>;
  accounts?: AccountStatus[];
  folders?: Folder[];
  syncResult?: SteamSyncResult;
}) {
  let syncCb: ((e: { payload: SyncProgress }) => void) | null = null;
  vi.mocked(listen).mockImplementation(async (_name, cb) => {
    syncCb = cb as unknown as (e: { payload: SyncProgress }) => void;
    return () => {};
  });
  const s = { ...defaultSettings, ...opts?.settings };
  const accounts = opts?.accounts ?? defaultAccounts;
  const folders = opts?.folders ?? defaultFolders;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "sync_now") return opts?.syncResult;
    if (cmd === "unlink_steam_account") Object.assign(s, {steamId: null, steamLocked: false});
    if (cmd === "get_settings") return {...s};
    if (cmd === "account_status") return accounts;
    if (cmd === "list_folders") return folders;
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

  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Settings />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  return {
    emitSync: (payload: SyncProgress) => {
      act(() => {
        syncCb?.({ payload });
      });
    },
  };
}

it("controla aparência, 6 cores na ordem certa, início e autostart", async () => {
  setup();
  await screen.findByRole("heading", { name: "Aparência" });

  // Tema: Escuro, Claro, Igual ao Windows
  expect(screen.getByRole("button", { name: "Escuro" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Igual ao Windows" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Claro" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { theme: "light" },
    }),
  );

  // 6 cores na ordem das Global Constraints
  const swatches = Array.from(document.querySelectorAll<HTMLButtonElement>(".sw button"));
  expect(swatches.map((b) => b.dataset.color)).toEqual([
    "#7b5cd6",
    "#5b67ff",
    "#10b981",
    "#ec4899",
    "#f97316",
    "#f2f2f2",
  ]);
  fireEvent.click(swatches[2]); // Verde #10b981
  expect(document.documentElement.style.getPropertyValue("--accent")).toBe(
    "#10b981",
  );
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { accent: "#10b981" },
    }),
  );

  // Abrir o Orbit na Home ou Biblioteca
  fireEvent.click(screen.getByRole("button", { name: "Biblioteca" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { startScreen: "library" },
    }),
  );

  // Abrir junto com o Windows
  fireEvent.click(screen.getByRole("switch", { name: "Abrir junto com o Windows" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { autostart: false },
    }),
  );
});

it("exibe contas, esconde chave salva, mostra RetroAchievements em breve sem campos", async () => {
  setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  expect(screen.queryByText("Epic Games")).toBeNull();
  expect(screen.queryByText("GOG Galaxy")).toBeNull();
  expect(screen.getByText("Em breve")).toBeTruthy();

  // Chave da Steam está salva e escondida até clicar em "Trocar chave"
  expect(screen.queryByLabelText(/Chave da Steam Web API/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Trocar chave" }));
  const keyInput = screen.getByLabelText(/Chave da Steam Web API/);
  fireEvent.change(keyInput, { target: { value: "NOVA-CHAVE" } });
  const profileInput = screen.getByLabelText("Perfil Steam");
  fireEvent.change(profileInput, { target: { value: "isoft_br" } });
  fireEvent.click(
    screen.getByRole("button", { name: "Vincular e salvar Steam" }),
  );

  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_secret", {
      key: "steamApiKey",
      value: "NOVA-CHAVE",
    }),
  );
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { steamId: "isoft_br", steamLocked: true },
    }),
  );
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("sync_now"));
  // Depois de salvo, o campo da chave volta a ficar escondido
  await waitFor(() =>
    expect(screen.queryByLabelText(/Chave da Steam Web API/)).toBeNull(),
  );

  // SteamGridDB salva chave
  const gridInput = screen.getByLabelText("Chave do SteamGridDB");
  fireEvent.change(gridInput, { target: { value: "GRID-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Salvar SteamGridDB" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_secret", {
      key: "steamGridDbKey",
      value: "GRID-123",
    }),
  );

  // RetroAchievements não tem campos
  const raRow = screen.getByText("RetroAchievements").closest(".opt")!;
  expect(raRow.parentElement?.querySelector("input[placeholder*='Retro']")).toBeNull();
});

it("gerencia pastas, notificações, sobre e barra de sincronização", async () => {
  vi.mocked(open).mockResolvedValue("E:\\MaisJogos");
  const { emitSync } = setup();
  await screen.findByText("D:\\Jogos");
  expect(screen.getByText("D:\\Conquistas")).toBeTruthy();

  // Alternar e remover pasta
  fireEvent.click(
    screen.getByRole("switch", { name: "Ativar pasta D:\\Jogos" }),
  );
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_folder_enabled", {
      id: 1,
      enabled: false,
    }),
  );

  fireEvent.click(screen.getByRole("button", { name: "Remover D:\\Conquistas" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("remove_folder", { id: 2 }),
  );

  // Adicionar pasta
  const addButtons = screen.getAllByRole("button", { name: /Adicionar pasta/ });
  fireEvent.click(addButtons[0]);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("add_folder", {
      kind: "games",
      path: "E:\\MaisJogos",
    }),
  );

  // Notificações + posição + Testar aviso
  fireEvent.click(screen.getByRole("button", { name: "Em cima à direita" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { notifyPosition: "top-right" },
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Testar aviso" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("test_toast"));

  // Sobre
  expect(screen.getByText(/0\.1\.0/)).toBeTruthy();
  expect(screen.getByText(/MIT/)).toBeTruthy();
  expect(screen.getByText(/Sua biblioteca e suas conquistas ficam neste PC/)).toBeTruthy();

  // Barra de progresso enquanto sync-progress != idle
  expect(screen.queryByRole("progressbar")).toBeNull();
  emitSync({ phase: "steam", done: 3, total: 10, error: null });
  expect(screen.getByRole("progressbar")).toBeTruthy();
  emitSync({ phase: "idle", done: 10, total: 10, error: null });
  expect(screen.queryByRole("progressbar")).toBeNull();
});

it("trava a conta principal da Steam quando steamLocked é verdadeiro", async () => {
  setup({
    settings: {
      steamId: "76561199078333878",
      steamLocked: true,
    },
  });
  await screen.findByText("Travada");
  expect(screen.queryByLabelText("Perfil Steam")).toBeNull();
  expect(screen.getByText(/Conta principal vinculada/)).toBeTruthy();
});

it("permite remover a chave da Steam salva", async () => {
  setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  fireEvent.click(screen.getByRole("button", { name: "Remover chave" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_secret", {
      key: "steamApiKey",
      value: "",
    }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText(/Chave da Steam Web API/)).toBeTruthy(),
  );
});

it("desvincula a conta após confirmação e permite escolher outra", async () => {
  setup({settings: {steamId:"76561199078333878",steamLocked:true}});
  const confirm = vi.spyOn(window,"confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    const button = await screen.findByRole("button",{name:"Desvincular conta"});
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Os jogos e conquistas já salvos continuam aqui"));
    expect(invoke).not.toHaveBeenCalledWith("unlink_steam_account");
    fireEvent.click(button);
    await screen.findByLabelText("Perfil Steam");
    expect(invoke).toHaveBeenCalledWith("unlink_steam_account");
  } finally {confirm.mockRestore()}
});

it("controla Rich Presence do Discord (toggle, modo e Application ID)", async () => {
  setup();
  await screen.findByRole("heading", { name: "Discord" });

  const toggle = screen.getByRole("switch", { name: "Ativar Rich Presence" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(screen.getByText(/foto vai para um endereço público/i)).toBeTruthy();
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { discordRpc: true },
    }),
  );
  await waitFor(() => expect(syncOrbitAvatarToDiscord).toHaveBeenCalledWith(true));

  fireEvent.click(screen.getByRole("button", { name: "Só fora da Steam" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { discordRpcMode: "non_steam" },
    }),
  );

  const appInput = screen.getByLabelText("Application ID do Discord");
  fireEvent.change(appInput, { target: { value: "123456789012345678" } });
  fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { discordAppId: "123456789012345678" },
    }),
  );
});

it("oculta a configuração inicial fora do desenvolvimento", async () => {
  vi.stubEnv("DEV", false);
  try {
    setup();
    await screen.findByText("Conectado como iSoft, 31 jogos");
    expect(screen.queryByRole("button", { name: "Testar configuração inicial" })).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("abre a pasta do registro de erros e explica o que sai do PC", async () => {
  setup();
  fireEvent.click(await screen.findByRole("button", { name: "Abrir pasta" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("open_log_folder"));
  expect(screen.getByText(/nome e bio vão para a nuvem/i)).toBeTruthy();
  expect(screen.queryByText("Seus dados ficam só neste PC.")).toBeNull();
});

it("conecta o webhook de erros sem mostrar o endereço e permite desconectar", async () => {
  setup();
  const url = "https://discord.com/api/webhooks/123/abc";
  const input = (await screen.findByLabelText("Webhook do Discord")) as HTMLInputElement;
  expect(input.type).toBe("password");
  expect(screen.getByText(/nome do seu perfil/i)).toBeTruthy();

  let connected = false;
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "set_log_webhook") connected = Boolean((args as { url: string }).url);
    if (cmd === "log_webhook_status") return { connected, error: null };
    return base(cmd, args);
  });
  fireEvent.change(input, { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "Conectar" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("set_log_webhook", { url }));

  fireEvent.click(await screen.findByRole("button", { name: "Desconectar" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("set_log_webhook", { url: "" }));
  expect(await screen.findByLabelText("Webhook do Discord")).toBeTruthy();
});
