// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
  act,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { it, expect, vi, afterEach } from "vitest";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { Settings } from "./Settings";
import { version } from "../../../package.json";
import { syncOrbitAvatarToDiscord } from "../../lib/services/supabase";
import type {
  AccountStatus,
  Folder,
  Settings as SettingsData,
  SyncProgress,
  SteamSyncResult,
  OrbitGamesSuggestion,
} from "../../lib/services/api";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("../../lib/services/supabase", async (original) => ({
  ...(await original<typeof import("../../lib/services/supabase")>()),
  syncOrbitAvatarToDiscord: vi.fn(async () => {}),
}));

// Só a seção escolhida na órbita fica acessível.
function go(name: string) {
  const nav = screen.getByRole("navigation", { name: "Seções de configurações" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}

const dialog = () => within(screen.getByRole("dialog"));

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.clearAllMocks();
  document.documentElement.style.removeProperty("--accent");
});

const defaultSettings: SettingsData = {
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

const retroOff: AccountStatus = {
  kind: "retro",
  state: "missing_key",
  detail: "Não conectado",
  count: null,
  user: null,
};
const retroOn: AccountStatus = {
  kind: "retro",
  state: "connected",
  detail: "Conectado como Ana, 12 jogos",
  count: 12,
  user: "Ana",
};

function setup(opts?: {
  settings?: Partial<SettingsData>;
  accounts?: AccountStatus[];
  folders?: Folder[];
  syncResult?: SteamSyncResult;
  syncing?: SyncProgress;
  retroError?: string;
  retroPending?: boolean;
  retroSyncError?: string;
  state?: unknown;
  orbit?: Partial<OrbitGamesSuggestion>;
  orbitError?: boolean;
}) {
  let syncCb: ((e: { payload: SyncProgress }) => void) | null = null;
  vi.mocked(listen).mockImplementation(async (_name, cb) => {
    syncCb = cb as unknown as (e: { payload: SyncProgress }) => void;
    return () => {};
  });
  const s = { ...defaultSettings, ...opts?.settings };
  const accounts = [...(opts?.accounts ?? [...defaultAccounts, retroOff])];
  const folders = [...(opts?.folders ?? defaultFolders)];
  const orbit: OrbitGamesSuggestion = {
    path: "C:\\Users\\x\\Documents\\OrbitGames",
    exists: false,
    oneDrive: false,
    current: null,
    ...opts?.orbit,
  };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "orbit_games_suggestion") {
      if (opts?.orbitError) throw "sem Documentos";
      const parent = (args as { parent: string | null } | undefined)?.parent;
      return parent ? { ...orbit, path: `${parent}\\OrbitGames`, oneDrive: parent.includes("OneDrive") } : { ...orbit };
    }
    if (cmd === "create_orbit_games") {
      const row: Folder = { id: 9, kind: "games", path: orbit.path, enabled: true, summary: "0 jogos" };
      folders.push(row);
      orbit.current = row.path;
      return row;
    }
    if (cmd === "retro_connect") {
      if (opts?.retroError) throw opts.retroError;
      if (opts?.retroPending) return new Promise(() => {});
      const { user } = args as { user: string };
      const next = { kind: "retro", state: "connected", detail: `Conectado como ${user}, 12 jogos`, count: 12, user } as const;
      accounts.splice(0, accounts.length, ...accounts.filter((a) => a.kind !== "retro"), next);
      return { user };
    }
    if (cmd === "retro_sync" && opts?.retroSyncError) {
      const i = accounts.findIndex((a) => a.kind === "retro");
      accounts[i] = { ...accounts[i], state: "error", detail: opts.retroSyncError };
      throw opts.retroSyncError;
    }
    if (cmd === "retro_disconnect") {
      accounts.splice(0, accounts.length, ...accounts.filter((a) => a.kind !== "retro"), retroOff);
      return;
    }
    if (cmd === "sync_now") return opts?.syncResult;
    if (cmd === "unlink_steam_account") Object.assign(s, {steamId: null, steamLocked: false});
    if (cmd === "get_settings") return {...s};
    if (cmd === "account_status") return [...accounts];
    if (cmd === "list_folders") return folders;
    if (cmd === "home")
      return { card: { name: "iSoft", avatar: null, avatarShape: "square" } };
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

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (opts?.syncing) client.setQueryData(["sync-progress"], opts.syncing);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[{ pathname: "/configuracoes", state: opts?.state }]}>
        <Settings />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  return {
    setRetro: (next: AccountStatus) => {
      accounts.splice(0, accounts.length, ...accounts.filter((a) => a.kind !== "retro"), next);
    },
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

  // Só existe o tema escuro: não há escolha de tema.
  expect(screen.queryByRole("button", { name: "Claro" })).toBeNull();

  // 6 cores na ordem das Global Constraints
  const swatches = Array.from(document.querySelectorAll<HTMLButtonElement>(".so-cores button"));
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
  fireEvent.click(screen.getByRole("radio", { name: "Biblioteca" }));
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

it("exibe contas, esconde chave salva, mostra RetroAchievements sem a conta ligada", async () => {
  setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  go("Contas e lojas");
  expect(screen.queryByText("Epic Games")).toBeNull();
  expect(screen.queryByText("GOG Galaxy")).toBeNull();
  expect(screen.queryByText("Em breve")).toBeNull();

  // Chave da Steam está salva e escondida até clicar em "Trocar chave"
  expect(screen.queryByLabelText(/Chave da Steam Web API/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Trocar chave" }));
  const keyInput = screen.getByLabelText(/Chave da Steam Web API/);
  fireEvent.change(keyInput, { target: { value: "NOVA-CHAVE" } });
  fireEvent.click(screen.getByRole("button", { name: "Salvar chave da Steam" }));

  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_secret", {
      key: "steamApiKey",
      value: "NOVA-CHAVE",
    }),
  );
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("sync_now"));
  // Depois de salvo, o campo da chave volta a ficar escondido
  await waitFor(() =>
    expect(screen.queryByLabelText(/Chave da Steam Web API/)).toBeNull(),
  );

  vi.mocked(invoke).mockClear();
  fireEvent.change(screen.getByLabelText("Perfil Steam"), {
    target: { value: "isoft_br" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Vincular conta" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { steamId: "isoft_br", steamLocked: true },
    }),
  );
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("sync_now"));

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

});

it("diz que a pasta foi encontrada sozinha e o que muda ao removê-la", async () => {
  setup({
    folders: [
      { id: 3, kind: "achievements", path: "C:\\RUNE", enabled: true, summary: "1 arquivo", auto: true },
    ],
  });
  await screen.findByText("C:\\RUNE");
  go("Pastas");
  expect(screen.getByText("Encontrada automaticamente")).toBeTruthy();
  expect(screen.getByText("1 arquivo")).toBeTruthy();
  expect(
    screen.getByText("O Orbit acha sozinho as pastas mais comuns e avisa na hora em que uma conquista é ganha."),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Remover C:\\RUNE" }));
  expect(
    dialog().getByText(
      "O Orbit para de procurar sozinho nesta pasta. Nenhum arquivo é apagado do seu PC.",
    ),
  ).toBeTruthy();
});

it("gerencia pastas, notificações, sobre e barra de sincronização", async () => {
  vi.mocked(open).mockResolvedValue("E:\\MaisJogos");
  const { emitSync } = setup();
  await screen.findByText("D:\\Jogos");
  expect(screen.getByText("D:\\Conquistas")).toBeTruthy();
  go("Pastas");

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
  expect(
    dialog().getByText(/deixa de procurar em D:\\Conquistas\. Nenhum arquivo é apagado/),
  ).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith("remove_folder", { id: 2 });
  fireEvent.click(dialog().getByRole("button", { name: "Remover pasta" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("remove_folder", { id: 2 }),
  );

  // Adicionar pasta
  const addButtons = screen.getAllByRole("button", { name: /Adicionar pasta/ });
  fireEvent.click(addButtons[0]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("add_folder", {
      kind: "games",
      path: "E:\\MaisJogos",
    }),
  );

  // Notificações + posição + Ver um aviso
  go("Notificações");
  fireEvent.click(screen.getByRole("radio", { name: "Em cima à direita" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { notifyPosition: "top-right" },
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Ver um aviso" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("test_toast"));

  // Sobre
  go("Sobre");
  expect(screen.getByText(`Versão ${version}`)).toBeTruthy();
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
  go("Contas e lojas");
  expect(screen.queryByLabelText("Perfil Steam")).toBeNull();
  expect(screen.getByText(/Conta principal vinculada/)).toBeTruthy();
});

it("permite remover a chave da Steam salva", async () => {
  setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  go("Contas e lojas");
  fireEvent.click(screen.getByRole("button", { name: "Remover chave" }));
  expect(invoke).not.toHaveBeenCalledWith("set_secret", {
    key: "steamApiKey",
    value: "",
  });
  fireEvent.click(dialog().getByRole("button", { name: "Remover chave" }));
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
  await screen.findByText("Travada");
  go("Contas e lojas");
  const button = screen.getByRole("button", { name: "Desvincular conta" });
  fireEvent.click(button);
  expect(dialog().getByText(/Os jogos e conquistas já salvos continuam aqui/)).toBeTruthy();
  fireEvent.click(dialog().getByRole("button", { name: "Cancelar" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(invoke).not.toHaveBeenCalledWith("unlink_steam_account");

  fireEvent.click(button);
  fireEvent.click(dialog().getByRole("button", { name: "Desvincular" }));
  await screen.findByLabelText("Perfil Steam");
  expect(invoke).toHaveBeenCalledWith("unlink_steam_account");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("controla Rich Presence do Discord (toggle, modo e Application ID)", async () => {
  setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  go("Discord");
  expect(screen.getByRole("heading", { name: "Discord" })).toBeTruthy();

  const toggle = screen.getByRole("switch", { name: "Mostrar no Discord" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(screen.getByText(/foto vai para um endereço público/i)).toBeTruthy();
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { discordRpc: true },
    }),
  );
  await waitFor(() => expect(syncOrbitAvatarToDiscord).toHaveBeenCalledWith(true));

  fireEvent.click(screen.getByRole("radio", { name: "Só fora da Steam" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("set_settings", {
      patch: { discordRpcMode: "non_steam" },
    }),
  );

  go("Desenvolvimento");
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
    expect(screen.queryByText("Testar configuração inicial")).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Seções de configurações" });
    expect(within(nav).getAllByRole("button")).toHaveLength(7);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("abre a pasta do registro de erros e explica o que sai do PC", async () => {
  setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  go("Sobre");
  fireEvent.click(screen.getByRole("button", { name: "Abrir pasta" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("open_log_folder"));
  expect(screen.getByText(/nome e bio vão para a nuvem/i)).toBeTruthy();
  expect(screen.queryByText("Seus dados ficam só neste PC.")).toBeNull();
});

it("conecta o webhook de erros sem mostrar o endereço e permite desconectar", async () => {
  setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  go("Desenvolvimento");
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

const DEV_ITEMS = [
  "Conta Orbit (Supabase)",
  "Application ID do Discord",
  "Enviar erros para o Discord",
];

it("agrupa conta Orbit, Application ID e envio de erros na seção de desenvolvimento", async () => {
  setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");

  // getByText falha se o item aparecer mais de uma vez
  for (const name of DEV_ITEMS) {
    expect(screen.getByText(name).closest("section")?.id).toBe("so-dev");
  }
});

it("oculta conta Orbit, Application ID e envio de erros fora do desenvolvimento", async () => {
  vi.stubEnv("DEV", false);
  try {
    setup();
    await screen.findByText("Conectado como iSoft, 31 jogos");
    for (const name of DEV_ITEMS) {
      expect(screen.queryByText(name)).toBeNull();
    }
    expect(screen.getByRole("switch", { name: "Mostrar no Discord", hidden: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Abrir pasta", hidden: true })).toBeTruthy();
    expect(screen.getByText("Steam", { selector: "b" })).toBeTruthy();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("mostra uma seção por vez, pela órbita e pelas setas, sem perder rascunho", async () => {
  setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  const nav = screen.getByRole("navigation", { name: "Seções de configurações" });
  expect(within(nav).getAllByRole("button")).toHaveLength(8);
  expect(screen.getByRole("heading", { name: "Aparência" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Contas e lojas" })).toBeNull();

  go("Contas e lojas");
  expect(screen.queryByRole("heading", { name: "Aparência" })).toBeNull();
  expect(
    within(nav).getByRole("button", { name: "Contas e lojas" }).getAttribute("aria-current"),
  ).toBe("true");
  fireEvent.change(screen.getByLabelText("Chave do SteamGridDB"), {
    target: { value: "rascunho" },
  });
  fireEvent.keyDown(within(nav).getByRole("button", { name: "Contas e lojas" }), {
    key: "ArrowDown",
  });
  expect(screen.getByRole("heading", { name: "Pastas" })).toBeTruthy();
  expect(document.activeElement).toBe(within(nav).getByRole("button", { name: "Pastas" }));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  expect((screen.getByLabelText("Chave do SteamGridDB") as HTMLInputElement).value).toBe(
    "rascunho",
  );
});

it("mostra a foto da conta vinculada no formato escolhido no perfil", async () => {
  setup({ settings: { steamId: "76561199078333878", steamLocked: true } });
  await screen.findByText("Travada");
  await waitFor(() =>
    expect(document.querySelector(".so-conta-av")?.getAttribute("data-shape")).toBe("square"),
  );
});

it("mostra o andamento da sincronização e some com o aviso depois de 5 s", async () => {
  const { emitSync } = setup({ syncResult: { status: "updated" } as SteamSyncResult });
  await screen.findByText("Conectado como iSoft, 31 jogos");
  emitSync({ phase: "steam", done: 3, total: 10, error: null });
  expect(screen.getByText("3 de 10")).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("30");
  emitSync({ phase: "stores", done: 0, total: 0, error: null });
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
  emitSync({ phase: "idle", done: 10, total: 10, error: null });

  vi.useFakeTimers({ shouldAdvanceTime: true });
  fireEvent.click(screen.getByRole("button", { name: "Sincronizar agora" }));
  expect(await screen.findByText("Sincronização da Steam concluída.")).toBeTruthy();
  act(() => {
    vi.advanceTimersByTime(5200);
  });
  expect(screen.queryByText("Sincronização da Steam concluída.")).toBeNull();
});

it("mantém o erro na tela até a pessoa fechar", async () => {
  const { emitSync } = setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  emitSync({ phase: "idle", done: 0, total: 0, error: "Steam fora do ar" });
  expect(screen.getByRole("alert").textContent).toContain("Steam fora do ar");
  fireEvent.click(screen.getByRole("button", { name: "Fechar aviso" }));
  expect(screen.queryByRole("alert")).toBeNull();
});

const familyAccounts: AccountStatus[] = [{ ...defaultAccounts[0], hasFamilyToken: true }];
const heading = (name: string) => screen.getByRole("heading", { name });

it("desconectar a Steam Família pede confirmação e leva o foco ao título da seção", async () => {
  setup({ accounts: familyAccounts });
  await screen.findByText("Conectado como iSoft, 31 jogos");
  go("Contas e lojas");
  fireEvent.click(screen.getByRole("button", { name: "Desconectar" }));
  expect(invoke).not.toHaveBeenCalledWith("steam_family_disconnect");
  fireEvent.click(dialog().getByRole("button", { name: "Desconectar" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("steam_family_disconnect"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(heading("Contas e lojas")));
});

it("fecha a confirmação quando a ação falha e mostra o erro na página", async () => {
  setup();
  await screen.findByText("D:\\Jogos");
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "remove_folder") throw "Banco ocupado";
    return base(cmd, args);
  });
  go("Pastas");
  fireEvent.click(screen.getByRole("button", { name: "Remover D:\\Jogos" }));
  fireEvent.click(dialog().getByRole("button", { name: "Remover pasta" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("alert").textContent).toContain("Banco ocupado");
});

it("depois de remover uma pasta, o foco vai para o título da seção", async () => {
  setup();
  await screen.findByText("D:\\Jogos");
  go("Pastas");
  fireEvent.click(screen.getByRole("button", { name: "Remover D:\\Jogos" }));
  fireEvent.click(dialog().getByRole("button", { name: "Remover pasta" }));
  await waitFor(() => expect(document.activeElement).toBe(heading("Pastas")));
});

it("Trocar foca o campo, e remover a chave descarta o que estava digitado", async () => {
  setup();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  go("Contas e lojas");
  fireEvent.click(screen.getByRole("button", { name: "Trocar chave" }));
  const input = screen.getByLabelText("Chave da Steam Web API");
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "METADE" } });
  fireEvent.click(screen.getByRole("button", { name: "Remover chave" }));
  fireEvent.click(dialog().getByRole("button", { name: "Remover chave" }));
  await waitFor(() => expect(document.activeElement).toBe(heading("Contas e lojas")));
  expect((screen.getByLabelText("Chave da Steam Web API") as HTMLInputElement).value).toBe("");
});

it("aberta no meio de uma sincronização, já mostra o andamento", async () => {
  const { emitSync } = setup({
    syncing: { phase: "folders", done: 1, total: 3, error: null } as SyncProgress,
  });
  expect(screen.getByRole("progressbar")).toBeTruthy();
  await screen.findByText("Conectado como iSoft, 31 jogos");
  emitSync({ phase: "idle", done: 3, total: 3, error: null });
  expect(screen.queryByRole("progressbar")).toBeNull();
});

const OFFER = "Crie uma pasta para seus jogos sem loja. O que você colocar nela aparece na Biblioteca.";
const ONEDRIVE =
  "Esta pasta é copiada para o OneDrive. Prefira outro local para não enviar os jogos para a nuvem.";

it("oferece criar a OrbitGames e passa a mostrar a pasta criada", async () => {
  setup();
  go("Pastas");
  expect(await screen.findByText(OFFER)).toBeTruthy();
  expect(screen.getByText("C:\\Users\\x\\Documents\\OrbitGames")).toBeTruthy();
  expect(screen.queryByText(ONEDRIVE)).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("create_orbit_games", expect.anything());

  fireEvent.click(screen.getByRole("button", { name: "Criar OrbitGames" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("create_orbit_games", { parent: null }),
  );
  await waitFor(() => expect(screen.queryByText(OFFER)).toBeNull());
  expect(await screen.findByText("OrbitGames", { selector: "b" })).toBeTruthy();
  expect(screen.getByText("0 jogos")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Criar OrbitGames" })).toBeNull();
});

it("avisa sobre o OneDrive no lugar sugerido", async () => {
  setup({ orbit: { oneDrive: true } });
  go("Pastas");
  expect(await screen.findByText(ONEDRIVE)).toBeTruthy();
});

it("Outro local mostra o lugar e o aviso, e só cria no botão", async () => {
  vi.mocked(open).mockResolvedValue("E:\\OneDrive");
  setup();
  go("Pastas");
  fireEvent.click(await screen.findByRole("button", { name: "Outro local" }));
  expect(await screen.findByText("E:\\OneDrive\\OrbitGames")).toBeTruthy();
  expect(screen.getByText(ONEDRIVE)).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith("orbit_games_suggestion", { parent: "E:\\OneDrive" });
  expect(invoke).not.toHaveBeenCalledWith("create_orbit_games", expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "Criar OrbitGames" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("create_orbit_games", { parent: "E:\\OneDrive" }),
  );
});

it("não muda nada se a escolha do local for cancelada", async () => {
  vi.mocked(open).mockResolvedValue(null);
  setup();
  go("Pastas");
  fireEvent.click(await screen.findByRole("button", { name: "Outro local" }));
  await waitFor(() => expect(open).toHaveBeenCalled());
  expect(screen.getByText("C:\\Users\\x\\Documents\\OrbitGames")).toBeTruthy();
  expect(invoke).not.toHaveBeenCalledWith("create_orbit_games", expect.anything());
});

it("avisa quando não dá para ver onde criar a OrbitGames", async () => {
  setup({ orbitError: true });
  go("Pastas");
  expect(await screen.findByText("Não foi possível ver onde criar a OrbitGames.")).toBeTruthy();
});

it("Outro local com falha volta ao local anterior e avisa", async () => {
  vi.mocked(open).mockResolvedValue("Z:\\fora");
  setup();
  const base = vi.mocked(invoke).getMockImplementation()!;
  let fail: (reason: string) => void = () => {};
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "orbit_games_suggestion" && (args as { parent: string | null }).parent)
      return new Promise((_, reject) => (fail = reject));
    return base(cmd, args);
  });
  go("Pastas");
  const create = () => screen.getByRole("button", { name: "Criar OrbitGames" }) as HTMLButtonElement;
  fireEvent.click(await screen.findByRole("button", { name: "Outro local" }));
  await waitFor(() => expect(create().disabled).toBe(true));
  fail("sumiu");
  expect(await screen.findByText("Não foi possível usar esse local.")).toBeTruthy();
  await waitFor(() => expect(create().disabled).toBe(false));
  expect(screen.getByText("C:\\Users\\x\\Documents\\OrbitGames")).toBeTruthy();
  fireEvent.click(create());
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_orbit_games", { parent: null }));
});

it("mostra Criando enquanto a pasta é criada", async () => {
  setup();
  const base = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "create_orbit_games") return new Promise(() => {});
    return base(cmd, args);
  });
  go("Pastas");
  fireEvent.click(await screen.findByRole("button", { name: "Criar OrbitGames" }));
  const button = await screen.findByRole("button", { name: "Criando…" });
  expect((button as HTMLButtonElement).disabled).toBe(true);
});

it("com a OrbitGames criada, mostra a linha com o caminho e o resumo", async () => {
  const path = "E:\\OrbitGames";
  setup({
    orbit: { current: path },
    folders: [
      { id: 9, kind: "games", path, enabled: true, summary: "Instale o jogo dentro desta pasta: Alfa" },
    ],
  });
  go("Pastas");
  expect(await screen.findByText("OrbitGames", { selector: "b" })).toBeTruthy();
  expect(screen.getByText(path)).toBeTruthy();
  expect(screen.getByText("Instale o jogo dentro desta pasta: Alfa")).toBeTruthy();
  expect(screen.queryByText(OFFER)).toBeNull();
  expect(screen.getByRole("button", { name: `Remover ${path}` })).toBeTruthy();
});

const raRow = () => screen.getByText("RetroAchievements").closest<HTMLElement>(".so-row")!;
const openAccounts = async () => {
  await screen.findByText("Conectado como iSoft, 31 jogos");
  go("Contas e lojas");
};
const typeRetro = () => {
  fireEvent.change(screen.getByLabelText("Usuário"), { target: { value: "Ana" } });
  fireEvent.change(screen.getByLabelText("Chave da API"), { target: { value: "CHAVE-RA" } });
  fireEvent.click(screen.getByRole("button", { name: "Conectar" }));
};

it("conecta o RetroAchievements e abre a página da chave", async () => {
  setup();
  await openAccounts();
  expect((screen.getByLabelText("Chave da API") as HTMLInputElement).type).toBe("password");
  fireEvent.click(screen.getByRole("button", { name: "Onde achar a chave" }));
  expect(invoke).toHaveBeenCalledWith("open_retro_page", { id: null });
  typeRetro();
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("retro_connect", { user: "Ana", key: "CHAVE-RA" }),
  );
  await screen.findByText("Conectado como Ana, 12 jogos");
  expect(screen.queryByLabelText("Chave da API")).toBeNull();
});

it("chave recusada mostra o erro junto dos campos e mantém o que foi digitado", async () => {
  setup({ retroError: "Usuário ou chave não conferem" });
  await openAccounts();
  typeRetro();
  const alert = await within(raRow()).findByRole("alert");
  expect(alert.textContent).toContain("Usuário ou chave não conferem");
  expect((screen.getByLabelText("Usuário") as HTMLInputElement).value).toBe("Ana");
  expect((screen.getByLabelText("Chave da API") as HTMLInputElement).value).toBe("CHAVE-RA");
});

it("conta ligada sincroniza e só desconecta depois de confirmar", async () => {
  setup({ accounts: [defaultAccounts[0], retroOn] });
  await openAccounts();
  fireEvent.click(within(raRow()).getByRole("button", { name: "Sincronizar" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("retro_sync"));
  fireEvent.click(within(raRow()).getByRole("button", { name: "Desconectar" }));
  expect(invoke).not.toHaveBeenCalledWith("retro_disconnect");
  expect(dialog().getByText(/jogos e conquistas .* continuam aqui/)).toBeTruthy();
  fireEvent.click(dialog().getByRole("button", { name: "Desconectar" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("retro_disconnect"));
  await screen.findByLabelText("Usuário");
  expect((screen.getByLabelText("Chave da API") as HTMLInputElement).value).toBe("");
  await waitFor(() => expect(document.activeElement).toBe(heading("Contas e lojas")));
});

it("conta ligada com erro continua ligada", async () => {
  setup({
    accounts: [defaultAccounts[0], { ...retroOn, state: "error", detail: "Sem conexão com o RetroAchievements" }],
  });
  await openAccounts();
  expect(within(raRow()).getByText("Sem conexão com o RetroAchievements")).toBeTruthy();
  expect(within(raRow()).getByRole("button", { name: "Desconectar" })).toBeTruthy();
  expect(within(raRow()).getByRole("button", { name: "Sincronizar" })).toBeTruthy();
  // outra chave não resolve falta de internet
  expect(within(raRow()).queryByRole("button", { name: /Trocar chave/ })).toBeNull();
  expect(screen.queryByLabelText("Chave da API")).toBeNull();
});

it("abre direto na seção pedida e mostra a fase do RetroAchievements", async () => {
  const { emitSync } = setup({ state: { section: "contas" } });
  await screen.findByRole("heading", { name: "Contas e lojas" });
  await waitFor(() => expect(document.activeElement).toBe(heading("Contas e lojas")));
  emitSync({ phase: "retro", done: 1, total: 3, error: null });
  expect(screen.getByText("Buscando no RetroAchievements")).toBeTruthy();
});

it("diz o que o RetroAchievements consulta e onde fica a chave", async () => {
  setup();
  await screen.findByRole("heading", { name: "Aparência" });
  go("Sobre");
  expect(screen.getByText(/RetroAchievements ligado.*chave fica guardada no Windows/)).toBeTruthy();
});

it("não chama de emulador a pasta de conquistas de jogos sem loja", async () => {
  setup();
  await screen.findByRole("heading", { name: "Aparência" });
  go("Pastas");
  expect(screen.getByRole("heading", { name: "Conquistas de jogos sem loja" })).toBeTruthy();
});

it("depois de conectar, o foco vai para o título da seção", async () => {
  setup();
  await openAccounts();
  typeRetro();
  await screen.findByText("Conectado como Ana, 12 jogos");
  await waitFor(() => expect(document.activeElement).toBe(heading("Contas e lojas")));
});

const idle: SyncProgress = { phase: "idle", done: 0, total: 0, error: null };

it("a chave aceita sai da tela e não volta quando a conta cai", async () => {
  const { setRetro, emitSync } = setup();
  await openAccounts();
  typeRetro();
  await screen.findByText("Conectado como Ana, 12 jogos");
  // sem "Desconectar", que também limparia o campo
  setRetro(retroOff);
  emitSync(idle);
  await screen.findByLabelText("Chave da API");
  expect((screen.getByLabelText("Chave da API") as HTMLInputElement).value).toBe("");
});

it("erro ao sincronizar atualiza a conta e aparece uma vez só", async () => {
  setup({ accounts: [defaultAccounts[0], retroOn], retroSyncError: "Sem conexão com o RetroAchievements" });
  await openAccounts();
  fireEvent.click(within(raRow()).getByRole("button", { name: "Sincronizar" }));
  await waitFor(() =>
    expect(within(raRow()).queryByText("Conectado como Ana, 12 jogos")).toBeNull(),
  );
  expect(within(raRow()).getAllByText("Sem conexão com o RetroAchievements")).toHaveLength(1);
});

const retroRefused: AccountStatus = { ...retroOn, state: "error", detail: "Usuário ou chave não conferem" };
const changeKey = () =>
  within(raRow()).getByRole("button", { name: "Trocar chave do RetroAchievements" });

it("chave recusada com conta ligada oferece trocar a chave", async () => {
  setup({ accounts: [defaultAccounts[0], retroRefused] });
  await openAccounts();
  fireEvent.click(changeKey());
  expect((screen.getByLabelText("Usuário") as HTMLInputElement).value).toBe("Ana");
  expect(document.activeElement).toBe(screen.getByLabelText("Chave da API"));
  fireEvent.change(screen.getByLabelText("Chave da API"), { target: { value: "NOVA" } });
  fireEvent.click(screen.getByRole("button", { name: "Conectar" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("retro_connect", { user: "Ana", key: "NOVA" }),
  );
  await screen.findByText("Conectado como Ana, 12 jogos");
  expect(screen.queryByLabelText("Chave da API")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(heading("Contas e lojas")));
});

it("trocar a chave pode ser cancelado", async () => {
  setup({ accounts: [defaultAccounts[0], retroRefused] });
  await openAccounts();
  fireEvent.click(changeKey());
  fireEvent.change(screen.getByLabelText("Chave da API"), { target: { value: "NOVA" } });
  fireEvent.click(within(raRow()).getByRole("button", { name: "Cancelar" }));
  expect(screen.queryByLabelText("Chave da API")).toBeNull();
  expect(document.activeElement).toBe(changeKey());
  fireEvent.click(changeKey());
  expect((screen.getByLabelText("Chave da API") as HTMLInputElement).value).toBe("");
});

it("dois cliques em Conectar fazem um pedido só", async () => {
  setup({ retroPending: true });
  await openAccounts();
  typeRetro();
  // typeRetro já deu o primeiro clique
  const button = within(raRow()).getByRole("button", { name: "Conectando" });
  fireEvent.click(button);
  fireEvent.submit(button.closest("form")!);
  expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "retro_connect")).toHaveLength(1);
});

const WRONG = "Usuário ou chave não conferem";
const typeNewKey = () =>
  fireEvent.change(screen.getByLabelText("Chave da API"), { target: { value: "NOVA" } });
const keyValue = () => (screen.getByLabelText("Chave da API") as HTMLInputElement).value;

it("trocar por outra chave recusada mostra o erro junto do campo, uma vez só", async () => {
  setup({ accounts: [defaultAccounts[0], retroRefused], retroError: WRONG });
  await openAccounts();
  fireEvent.click(changeKey());
  typeNewKey();
  fireEvent.click(within(raRow()).getByRole("button", { name: "Conectar" }));
  const alert = await within(raRow()).findByRole("alert");
  expect(alert.textContent).toBe(WRONG);
  expect(within(raRow()).getAllByText(WRONG)).toHaveLength(1);
  expect(keyValue()).toBe("NOVA");
});

it("não dá para cancelar no meio da conexão", async () => {
  setup({ accounts: [defaultAccounts[0], retroRefused], retroPending: true });
  await openAccounts();
  fireEvent.click(changeKey());
  typeNewKey();
  fireEvent.click(within(raRow()).getByRole("button", { name: "Conectar" }));
  const cancel = within(raRow()).getByRole("button", { name: "Cancelar" });
  expect((cancel as HTMLButtonElement).disabled).toBe(true);
});

it("um cancelamento antigo não rouba o foco depois de reconectar", async () => {
  const { setRetro, emitSync } = setup({ accounts: [defaultAccounts[0], retroRefused] });
  await openAccounts();
  fireEvent.click(changeKey());
  fireEvent.click(within(raRow()).getByRole("button", { name: "Cancelar" }));
  fireEvent.click(changeKey());
  typeNewKey();
  fireEvent.click(within(raRow()).getByRole("button", { name: "Conectar" }));
  await screen.findByText("Conectado como Ana, 12 jogos");
  await waitFor(() => expect(document.activeElement).toBe(heading("Contas e lojas")));
  setRetro(retroRefused);
  emitSync(idle);
  await waitFor(() => expect(changeKey()).toBeTruthy());
  expect(document.activeElement).toBe(heading("Contas e lojas"));
});

it("se o erro some sozinho, o formulário fecha e esquece a chave digitada", async () => {
  const { setRetro, emitSync } = setup({ accounts: [defaultAccounts[0], retroRefused] });
  await openAccounts();
  fireEvent.click(changeKey());
  typeNewKey();
  setRetro(retroOn);
  emitSync(idle);
  await screen.findByText("Conectado como Ana, 12 jogos");
  expect(screen.queryByLabelText("Chave da API")).toBeNull();
  setRetro(retroRefused);
  emitSync(idle);
  await waitFor(() => expect(changeKey()).toBeTruthy());
  expect(screen.queryByLabelText("Chave da API")).toBeNull();
  fireEvent.click(changeKey());
  expect(keyValue()).toBe("");
});
