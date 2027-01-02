// @vitest-environment jsdom
import { act, render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Auth } from "./Auth";
import { getStoredSession, isOfflineBypass, saveSupabaseConfig } from "../../lib/services/supabase";

const tauri = vi.hoisted(() => ({
  on: false,
  progress: null as null | ((e: { payload: unknown }) => void),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => tauri.on,
  convertFileSrc: (p: string) => p,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_name: string, handler: (e: { payload: unknown }) => void) => {
    tauri.progress = handler;
    return () => {};
  }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMaximized: async () => false,
    onResized: async () => () => {},
  }),
}));

const clock = { now: 0, auto: true };

const USERS = [
  { steamId: "76561198000000001", personaName: "iSoft", accountName: "ysoftzx", mostRecent: true, avatar: null },
  { steamId: "76561198000000002", personaName: "Dudinha", accountName: "dudinha_018", mostRecent: false, avatar: null },
];

type Handlers = Record<string, (args?: unknown) => unknown>;
function backend(extra: Handlers = {}) {
  vi.mocked(invoke).mockImplementation((async (cmd: string, args?: unknown) => {
    if (extra[cmd]) return extra[cmd](args);
    if (cmd === "detect_steam")
      return { found: true, steamDir: "C:\\Steam", steamId: USERS[0].steamId, personaName: "iSoft", installedCount: 7, users: USERS };
    if (cmd === "get_settings") return { steamId: null, steamLocked: false };
    if (cmd === "list_games") return [{ id: 1 }, { id: 2 }, { id: 3 }];
    return undefined;
  }) as typeof invoke);
}

function configure() {
  saveSupabaseConfig({ url: "https://demo.supabase.co", anonKey: "anon-key-test" });
}
function reply(body: unknown, status = 200) {
  vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify(body), { status }));
}
const session = (id: string, email: string) => ({
  access_token: "tok",
  refresh_token: "ref",
  expires_in: 3600,
  user: { id, email, user_metadata: { username: "iSoft" } },
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const next = () => click("Continuar");
const callsOf = (cmd: string) => vi.mocked(invoke).mock.calls.filter((c) => c[0] === cmd);

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}
function mount(url = "/entrar", onDone?: () => void) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="*" element={<Auth onDone={onDone} />} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

async function login(password = "segredo123") {
  type("E-mail", "isoft@orbit.gg");
  next();
  type("Senha", password);
  click("Entrar");
}
/** Cadastro até a senha repetida (cria a conta). */
function signup(email = "novo@orbit.gg") {
  click("Criar conta");
  type("Nome de usuário", "iSoft");
  next();
  type("E-mail", email);
  next();
  type("Senha", "123456");
  next();
  type("Repita a senha", "123456");
  next();
}
async function toSteam(email = "novo2@orbit.gg") {
  reply(session("u3", email));
  signup(email);
  await screen.findByRole("heading", { name: "Qual é a sua foto?" });
  next();
  await screen.findByRole("radio", { name: /Dudinha/ });
}

beforeEach(() => {
  localStorage.clear();
  tauri.on = false;
  tauri.progress = null;
  clock.now = 0;
  clock.auto = true;
  vi.spyOn(performance, "now").mockImplementation(() => (clock.auto ? (clock.now += 1000) : clock.now));
  vi.stubGlobal("fetch", vi.fn());
  // jsdom não desenha em canvas
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  backend();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("faz login com Supabase e sincroniza nome local", async () => {
  configure();
  reply(session("u1", "isoft@orbit.gg"));
  const onDone = vi.fn();
  mount("/entrar", onDone);
  await login();
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(getStoredSession()?.user.username).toBe("iSoft");
  expect(invoke).toHaveBeenCalledWith("update_profile", { patch: { name: "iSoft" } });
});

it("mostra o erro de senha no passo da senha", async () => {
  configure();
  reply({ error_description: "Invalid login credentials" }, 400);
  mount();
  type("E-mail", "isoft@orbit.gg");
  next();
  click("Entrar");
  expect(screen.getByRole("alert").textContent).toBe("Preencha e-mail e senha.");
  type("Senha", "errada");
  click("Entrar");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("E-mail ou senha incorretos."));
  expect(screen.getByLabelText("Senha")).toBeTruthy();
});

it("valida cada passo do cadastro e pede a confirmação do e-mail", async () => {
  configure();
  reply({ user: { id: "u2", email: "novo@orbit.gg" } });
  mount();
  click("Criar conta");
  next();
  expect(screen.getByRole("alert").textContent).toBe("Escolha um nome de usuário.");
  type("Nome de usuário", "Dudu");
  next();
  next();
  expect(screen.getByRole("alert").textContent).toBe("Preencha e-mail e senha.");
  type("E-mail", "semarroba");
  next();
  expect(screen.getByRole("alert").textContent).toBe("Informe um e-mail válido.");
  type("E-mail", "novo@orbit.gg");
  next();
  type("Senha", "123");
  next();
  expect(screen.getByRole("alert").textContent).toBe("A senha precisa ter pelo menos 6 caracteres.");
  type("Senha", "123456");
  next();
  expect(screen.getByRole("heading", { name: "Digite a senha de novo" })).toBeTruthy();
  type("Repita a senha", "diferente");
  next();
  expect(screen.getByRole("alert").textContent).toBe("As senhas não coincidem.");
  expect(fetch).not.toHaveBeenCalled();
  type("Repita a senha", "123456");
  next();
  await screen.findByRole("heading", { name: "Confirme seu e-mail" });
  click("Já confirmei");
  expect((screen.getByLabelText("E-mail") as HTMLInputElement).value).toBe("novo@orbit.gg");
  expect(screen.getByRole("heading", { name: "Qual é o seu e-mail?" })).toBeTruthy();
});

it("cadastra, escolhe a foto e a conta da Steam e sincroniza", async () => {
  configure();
  backend({ pick_image: () => "C:\\fotos\\eu.png" });
  const onDone = vi.fn();
  mount("/entrar", onDone);
  reply(session("u3", "novo2@orbit.gg"));
  signup("novo2@orbit.gg");
  await screen.findByRole("heading", { name: "Qual é a sua foto?" });
  click("Escolher foto");
  await screen.findByRole("button", { name: "Trocar foto" });
  fireEvent.click(screen.getByRole("radio", { name: "Quadrada" }));
  type("Bio (opcional)", "  Jogo de tudo  ");
  next();
  fireEvent.click(await screen.findByRole("radio", { name: /Dudinha/ }));
  click("Tenho uma chave da Steam Web API");
  type("Chave da Steam Web API", " abc ");
  click("Buscar meus jogos");
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  expect(invoke).toHaveBeenCalledWith("update_profile", {
    patch: { name: "iSoft", avatar: "C:\\fotos\\eu.png", bio: "Jogo de tudo", avatarShape: "square" },
  });
  expect(invoke).toHaveBeenCalledWith("set_secret", { key: "steamApiKey", value: "abc" });
  expect(invoke).toHaveBeenCalledWith("set_settings", {
    patch: { steamId: "76561198000000002", steamLocked: true },
  });
  expect(invoke).toHaveBeenCalledWith("sync_now");
  expect(screen.getByTestId("where").textContent).toBe("/entrar");
});

it("'Agora não' na Steam salva o perfil e entra sem sincronizar", async () => {
  configure();
  const onDone = vi.fn();
  mount("/entrar", onDone);
  await toSteam();
  click("Agora não");
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(invoke).toHaveBeenCalledWith("update_profile", { patch: { name: "iSoft" } });
  expect(callsOf("sync_now")).toHaveLength(0);
  expect(callsOf("skip_local_steam")).toHaveLength(1);
  expect(callsOf("set_settings")).toHaveLength(0);
});

it("sem contas detectadas pede o perfil da Steam", async () => {
  backend({ detect_steam: () => ({ found: false, steamDir: null, steamId: null, personaName: null, installedCount: 0, users: [] }) });
  const onDone = vi.fn();
  mount("/entrar?etapa=conectar", onDone);
  next();
  await screen.findByLabelText("Perfil Steam principal (ID, link ou nome)");
  click("Buscar meus jogos");
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe("Selecione qual conta da Steam será a sua conta principal."),
  );
  type("Perfil Steam principal (ID, link ou nome)", "76561198000000009");
  click("Buscar meus jogos");
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(invoke).toHaveBeenCalledWith("set_settings", {
    patch: { steamId: "76561198000000009", steamLocked: true },
  });
});

it("?etapa=conectar abre na foto com os passos da conta acesos e travados", () => {
  mount("/entrar?etapa=conectar");
  expect(screen.getByRole("heading", { name: "Qual é a sua foto?" })).toBeTruthy();
  for (const name of ["Mudar nome", "Mudar e-mail", "Mudar senha"]) {
    expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
  }
  expect(screen.queryByRole("button", { name: "Voltar" })).toBeNull();
});

it("com a Steam travada mostra a conta vinculada e só sincroniza", async () => {
  backend({ get_settings: () => ({ steamId: USERS[1].steamId, steamLocked: true }) });
  const onDone = vi.fn();
  mount("/entrar?etapa=conectar", onDone);
  next();
  await screen.findByText("Conta principal vinculada");
  click("Buscar meus jogos");
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(callsOf("set_settings")).toHaveLength(0);
});

it("permite continuar sem conta no modo local", () => {
  configure();
  const onDone = vi.fn();
  mount("/entrar", onDone);
  click("Usar sem conta, só neste PC");
  expect(isOfflineBypass()).toBe(true);
  expect(onDone).toHaveBeenCalled();
});

it("volta pela estrela antes da conta existir e não depois", async () => {
  configure();
  mount();
  click("Criar conta");
  type("Nome de usuário", "Dudu");
  next();
  type("E-mail", "novo@orbit.gg");
  next();
  click("Mudar nome");
  expect((screen.getByLabelText("Nome de usuário") as HTMLInputElement).value).toBe("Dudu");
  next();
  next();
  type("Senha", "123456");
  next();
  type("Repita a senha", "123456");
  reply({ msg: "User already registered" }, 422);
  next();
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Este e-mail já está cadastrado."));
  click("Mudar e-mail");
  next();
  next();
  reply(session("u4", "novo@orbit.gg"));
  next();
  await screen.findByRole("heading", { name: "Qual é a sua foto?" });
  expect((screen.getByRole("button", { name: "Mudar nome" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Voltar" })).toBeNull();
});

it("entra enquanto o Orbit busca sem navegar duas vezes", async () => {
  configure();
  reply(session("u1", "isoft@orbit.gg"));
  tauri.on = true;
  let resolve!: () => void;
  backend({ sync_now: () => new Promise<void>((r) => (resolve = r)) });
  const onDone = vi.fn();
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "Date"] });
  mount("/entrar", onDone);
  await login();
  await screen.findByRole("heading", { name: "Ligando seus jogos" });
  await waitFor(() => expect(tauri.progress).not.toBeNull());
  const bar = screen.getByRole("progressbar", { name: "Progresso da busca" });
  act(() => tauri.progress?.({ payload: { phase: "steam", done: 5, total: 10, error: null } }));
  expect(bar.getAttribute("aria-valuenow")).toBe("65");
  expect(screen.getByRole("heading", { name: "Ligando seus jogos" }).parentElement!.textContent).toContain("5 de 10");
  act(() => tauri.progress?.({ payload: { phase: "stores", done: 0, total: 0, error: null } }));
  expect(bar.getAttribute("aria-valuenow")).toBe("65");
  expect(screen.queryByRole("button", { name: "Entrar enquanto o Orbit busca" })).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(4100));
  click("Entrar enquanto o Orbit busca");
  expect(onDone).toHaveBeenCalledTimes(1);
  await act(async () => {
    resolve();
    await vi.advanceTimersByTimeAsync(2500);
  });
  expect(onDone).toHaveBeenCalledTimes(1);
});

it("quem entrou vê a saudação e entra sozinho", async () => {
  configure();
  reply(session("u1", "isoft@orbit.gg"));
  tauri.on = true;
  const onDone = vi.fn();
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "Date"] });
  mount("/entrar", onDone);
  await login();
  await screen.findByRole("heading", { name: "Que bom te ver, iSoft" });
  expect(onDone).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1900));
  expect(onDone).toHaveBeenCalledTimes(1);
});

it("conta nova vê quantos jogos entraram e abre o Orbit", async () => {
  configure();
  tauri.on = true;
  mount();
  await toSteam();
  fireEvent.click(screen.getByRole("radio", { name: /Dudinha/ }));
  click("Buscar meus jogos");
  await screen.findByRole("heading", { name: "Seu Orbit está pronto" });
  await screen.findByText("3 jogos na sua Biblioteca.");
  click("Abrir o Orbit");
  expect(screen.getByTestId("where").textContent).toBe("/biblioteca");
});

it("mostra o aviso quando a sincronização falha e deixa voltar", async () => {
  configure();
  backend({
    sync_now: () => {
      throw new Error("Chave da Steam inválida.");
    },
  });
  const onDone = vi.fn();
  mount("/entrar", onDone);
  await toSteam();
  fireEvent.click(screen.getByRole("radio", { name: /Dudinha/ }));
  click("Buscar meus jogos");
  await screen.findByRole("heading", { name: "Aviso na sincronização" });
  expect(screen.getByRole("alert").textContent).toBe("Chave da Steam inválida.");
  click("Voltar");
  expect(screen.getByRole("heading", { name: "Qual é a sua Steam?" })).toBeTruthy();
  click("Buscar meus jogos");
  await screen.findByRole("heading", { name: "Aviso na sincronização" });
  click("Ir para a biblioteca");
  expect(onDone).toHaveBeenCalledTimes(1);
});

it("sem projeto Supabase pede a configuração no primeiro passo", () => {
  vi.stubEnv("VITE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
  mount();
  type("E-mail", "isoft@orbit.gg");
  next();
  expect(screen.getByRole("alert").textContent).toBe(
    "Configure a URL e a chave pública do seu projeto Supabase abaixo.",
  );
  type("URL do projeto Supabase", "https://demo.supabase.co");
  type("Chave pública (publishable/anon)", "anon");
  click("Salvar configuração Supabase");
  expect(screen.getAllByText("Projeto Supabase configurado.")).toHaveLength(2);
  next();
  expect(screen.getByLabelText("Senha")).toBeTruthy();
});

it("tem os campos prontos para o gerenciador de senhas", () => {
  configure();
  const { container } = mount();
  const email = screen.getByLabelText("E-mail");
  expect(email.getAttribute("autocomplete")).toBe("username");
  expect(document.activeElement).toBe(email);
  type("E-mail", "isoft@orbit.gg");
  next();
  expect(screen.getByLabelText("Senha").getAttribute("autocomplete")).toBe("current-password");
  const hidden = container.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
  expect(hidden.value).toBe("isoft@orbit.gg");
  expect(hidden.tabIndex).toBe(-1);
  expect(hidden.getAttribute("aria-hidden")).toBe("true");
});

it("com duas contas e nenhuma marcada pede a escolha e não vincula", async () => {
  // o steamId detectado não vale como escolha, nem um salvo que não está na lista
  backend({ get_settings: () => ({ steamId: "76561198000000777", steamLocked: false }) });
  const onDone = vi.fn();
  mount("/entrar?etapa=conectar", onDone);
  next();
  await screen.findByRole("radio", { name: /Dudinha/ });
  click("Buscar meus jogos");
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe("Selecione qual conta da Steam será a sua conta principal."),
  );
  expect(callsOf("set_settings")).toHaveLength(0);
  expect(callsOf("sync_now")).toHaveLength(0);
  expect(onDone).not.toHaveBeenCalled();
});

const SUGGESTION = { path: "C:\\Users\\eu\\Documents\\OrbitGames", exists: false, oneDrive: false, current: null as string | null };
const FOLDER = { id: 1, kind: "games", path: SUGGESTION.path, enabled: true, summary: "" };

/** Abre a configuração no Tauri e anda até o passo dos jogos. */
async function toGames({ extra = {}, skipSteam = false, onDone }: { extra?: Handlers; skipSteam?: boolean; onDone?: () => void } = {}) {
  tauri.on = true;
  backend({ orbit_games_suggestion: () => SUGGESTION, create_orbit_games: () => FOLDER, ...extra });
  mount("/entrar?etapa=conectar", onDone);
  next();
  fireEvent.click(await screen.findByRole("radio", { name: /Dudinha/ }));
  if (skipSteam) click("Agora não");
  else next();
  await screen.findByRole("heading", { name: "Tem jogos fora das lojas?" });
}
const order = () =>
  vi.mocked(invoke).mock.calls.map((c) => c[0] as string).filter((c) => ["create_orbit_games", "set_secret", "set_settings", "skip_local_steam", "sync_now"].includes(c));

it("passa da Steam para os jogos sem gravar nada e cria a pasta antes de buscar", async () => {
  await toGames();
  expect(screen.getByText("Coloque a pasta do jogo em OrbitGames e ele aparece na Biblioteca.")).toBeTruthy();
  expect(screen.getByText(SUGGESTION.path)).toBeTruthy();
  expect(screen.queryByText(/OneDrive/)).toBeNull();
  expect(screen.getByRole("button", { name: "Mudar Steam" }).textContent).toBe("Dudinha");
  expect(order()).toEqual([]);
  click("Criar e buscar meus jogos");
  await screen.findByRole("heading", { name: "Seu Orbit está pronto" });
  expect(invoke).toHaveBeenCalledWith("create_orbit_games", { parent: null });
  expect(order()).toEqual(["create_orbit_games", "set_settings", "sync_now"]);
  expect(screen.getByRole("button", { name: "Mudar pasta" }).textContent).toBe("OrbitGames");
});

it("'Outro local' só guarda a escolha até o botão principal", async () => {
  vi.mocked(open).mockResolvedValue("D:\\Jogos");
  // o backend responde pelo local escolhido
  const suggest = (args?: unknown) => {
    const parent = (args as { parent?: string | null } | undefined)?.parent;
    return parent ? { ...SUGGESTION, path: parent + "\\OrbitGames" } : { ...SUGGESTION, oneDrive: true };
  };
  await toGames({ extra: { orbit_games_suggestion: suggest } });
  expect(screen.getByText(/Esta pasta é copiada para o OneDrive/)).toBeTruthy();
  click("Outro local");
  await screen.findByText("D:\\Jogos\\OrbitGames");
  expect(open).toHaveBeenCalledWith({ directory: true, multiple: false });
  expect(screen.queryByText(/OneDrive/)).toBeNull();
  expect(invoke).toHaveBeenCalledWith("orbit_games_suggestion", { parent: "D:\\Jogos" });
  expect(callsOf("create_orbit_games")).toHaveLength(0);
  click("Criar e buscar meus jogos");
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_orbit_games", { parent: "D:\\Jogos" }));
});

it("erro ao criar a pasta aparece no passo e mantém a escolha", async () => {
  vi.mocked(open).mockResolvedValue("D:\\Jogos");
  await toGames({
    extra: {
      orbit_games_suggestion: (args?: unknown) =>
        (args as { parent?: string } | undefined)?.parent ? { ...SUGGESTION, path: "D:\\Jogos\\OrbitGames" } : SUGGESTION,
      create_orbit_games: () => {
        throw "Escolha uma pasta que exista neste PC";
      },
    },
  });
  click("Outro local");
  await screen.findByText("D:\\Jogos\\OrbitGames");
  click("Criar e buscar meus jogos");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Escolha uma pasta que exista neste PC"));
  expect(screen.getByText("D:\\Jogos\\OrbitGames")).toBeTruthy();
  expect(callsOf("sync_now")).toHaveLength(0);
  expect(callsOf("set_settings")).toHaveLength(0);
});

it("com a pasta já pronta só busca", async () => {
  await toGames({ extra: { orbit_games_suggestion: () => ({ ...SUGGESTION, exists: true, current: "E:\\OrbitGames" }) } });
  expect(screen.getByText("Sua pasta OrbitGames já está pronta")).toBeTruthy();
  expect(screen.getByText("E:\\OrbitGames")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Outro local" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Agora não" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Buscar meus jogos" }));
  click("Buscar meus jogos");
  await waitFor(() => expect(callsOf("sync_now")).toHaveLength(1));
  expect(callsOf("create_orbit_games")).toHaveLength(0);
});

it("'Agora não' nos jogos busca a Steam sem criar a pasta", async () => {
  await toGames();
  click("Agora não");
  await screen.findByRole("heading", { name: "Seu Orbit está pronto" });
  expect(order()).toEqual(["set_settings", "sync_now"]);
  expect(screen.getByRole("button", { name: "Mudar pasta" }).textContent).toBe("sem pasta");
});

it("quem pula a Steam mas cria a pasta sincroniza sem vincular", async () => {
  await toGames({ skipSteam: true });
  expect(screen.getByRole("button", { name: "Mudar Steam" }).textContent).toBe("sem Steam");
  click("Criar e buscar meus jogos");
  await screen.findByRole("heading", { name: "Seu Orbit está pronto" });
  expect(order()).toEqual(["create_orbit_games", "skip_local_steam", "sync_now"]);
});

it("quem pula os dois entra direto", async () => {
  const onDone = vi.fn();
  await toGames({ skipSteam: true, onDone });
  click("Agora não");
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(order()).toEqual(["skip_local_steam"]);
});

it("com a Steam travada, pular não desliga o vínculo automático", async () => {
  const onDone = vi.fn();
  backend({ get_settings: () => ({ steamId: USERS[1].steamId, steamLocked: true }) });
  mount("/entrar?etapa=conectar", onDone);
  next();
  await screen.findByText("Conta principal vinculada");
  click("Agora não");
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(callsOf("skip_local_steam")).toHaveLength(0);
});

it("falha ao recusar a Steam não impede a busca", async () => {
  await toGames({
    skipSteam: true,
    extra: {
      skip_local_steam: () => {
        throw "falhou";
      },
    },
  });
  click("Criar e buscar meus jogos");
  await screen.findByRole("heading", { name: "Seu Orbit está pronto" });
  expect(callsOf("sync_now")).toHaveLength(1);
});

it("sem a sugestão de pasta o passo dos jogos é pulado", async () => {
  tauri.on = true;
  backend({
    orbit_games_suggestion: () => {
      throw "sem Documentos";
    },
  });
  mount("/entrar?etapa=conectar");
  next();
  fireEvent.click(await screen.findByRole("radio", { name: /Dudinha/ }));
  click("Buscar meus jogos");
  await screen.findByRole("heading", { name: "Seu Orbit está pronto" });
  expect(order()).toEqual(["set_settings", "sync_now"]);
});

it("depois do erro de sincronização volta aos jogos sem criar a pasta de novo", async () => {
  let fail = true;
  await toGames({
    extra: {
      sync_now: () => {
        if (fail) throw new Error("Sem internet.");
      },
    },
  });
  click("Criar e buscar meus jogos");
  await screen.findByRole("heading", { name: "Aviso na sincronização" });
  click("Voltar");
  expect(screen.getByRole("heading", { name: "Tem jogos fora das lojas?" })).toBeTruthy();
  expect(screen.getByText("Sua pasta OrbitGames já está pronta")).toBeTruthy();
  fail = false;
  click("Buscar meus jogos");
  await screen.findByRole("heading", { name: "Seu Orbit está pronto" });
  expect(callsOf("create_orbit_games")).toHaveLength(1);
});

// ---- achados da revisão ----

it("clique duplo, Enter segurado e envio logo depois da troca não atravessam o passo", () => {
  configure();
  mount();
  // relógio na mão desde a troca de passo
  clock.auto = false;
  clock.now = 1000;
  click("Criar conta");
  type("Nome de usuário", "Dudu");
  const button = () => screen.getByRole("button", { name: "Continuar" });
  expect(fireEvent.keyDown(screen.getByLabelText("Nome de usuário"), { key: "Enter", repeat: true })).toBe(false);

  clock.now += 300;
  fireEvent.click(button(), { detail: 2 });
  expect(screen.getByLabelText("Nome de usuário")).toBeTruthy();
  fireEvent.click(button(), { detail: 1 });
  type("E-mail", "a@b.com");
  clock.now += 100;
  fireEvent.click(button(), { detail: 1 });
  expect(screen.getByLabelText("E-mail")).toBeTruthy();
  clock.now += 200;
  // envio pelo teclado tem detail 0
  fireEvent.click(button(), { detail: 0 });
  expect(screen.getByLabelText("Senha")).toBeTruthy();
});

it("passado meio segundo, cliques rápidos valem", () => {
  configure();
  mount();
  click("Criar conta");
  type("Nome de usuário", "Dudu");
  clock.auto = false;
  clock.now += 600;
  fireEvent.click(screen.getByRole("button", { name: "Continuar" }), { detail: 3 });
  expect(screen.getByLabelText("E-mail")).toBeTruthy();
});

it("depois do erro o foco volta: ao campo, ou ao botão onde não há campo", async () => {
  configure();
  reply({ error_description: "Invalid login credentials" }, 400);
  mount();
  type("E-mail", "a@b.com");
  next();
  type("Senha", "errada");
  (document.activeElement as HTMLElement).blur();
  click("Entrar");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("E-mail ou senha incorretos."));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Senha")));
  cleanup();

  await toGames({
    extra: {
      create_orbit_games: () => {
        throw "Sem permissão";
      },
    },
  });
  (document.activeElement as HTMLElement).blur();
  click("Criar e buscar meus jogos");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Sem permissão"));
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Criar e buscar meus jogos" })),
  );
});

it("sugestão de pasta demorando: avisa no botão e desiste em 4 s", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "Date"] });
  tauri.on = true;
  backend({ orbit_games_suggestion: () => new Promise(() => {}) });
  mount("/entrar?etapa=conectar");
  next();
  fireEvent.click(await screen.findByRole("radio", { name: /Dudinha/ }));
  next();
  await screen.findByRole("button", { name: "Um momento…" });
  await act(() => vi.advanceTimersByTimeAsync(4100));
  await screen.findByRole("heading", { name: "Seu Orbit está pronto" });
  expect(order()).toEqual(["set_settings", "sync_now"]);
});

it("o caminho da pasta só quebra entre uma pasta e outra", async () => {
  await toGames();
  const path = screen.getByText(SUGGESTION.path);
  expect(path.querySelectorAll("wbr")).toHaveLength(SUGGESTION.path.split("\\").length - 1);
});

it("com a Steam travada o botão principal recebe o foco", async () => {
  backend({ get_settings: () => ({ steamId: USERS[1].steamId, steamLocked: true }) });
  mount("/entrar?etapa=conectar");
  next();
  await screen.findByText("Conta principal vinculada");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Buscar meus jogos" }));
});

it("ao voltar do erro a chave preenchida continua aberta", async () => {
  backend({
    sync_now: () => {
      throw new Error("Chave recusada.");
    },
  });
  mount("/entrar?etapa=conectar");
  next();
  fireEvent.click(await screen.findByRole("radio", { name: /Dudinha/ }));
  click("Tenho uma chave da Steam Web API");
  type("Chave da Steam Web API", "abc");
  click("Buscar meus jogos");
  await screen.findByRole("heading", { name: "Aviso na sincronização" });
  click("Voltar");
  expect((screen.getByLabelText("Chave da Steam Web API") as HTMLInputElement).value).toBe("abc");
});

it("Enter nos campos do Supabase salva a configuração sem enviar o passo", () => {
  vi.stubEnv("VITE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
  mount();
  type("E-mail", "a@b.com");
  click("Configurar projeto Supabase");
  type("URL do projeto Supabase", "https://demo.supabase.co");
  type("Chave pública (publishable/anon)", "anon");
  expect(fireEvent.keyDown(screen.getByLabelText("Chave pública (publishable/anon)"), { key: "Enter" })).toBe(false);
  expect(screen.getByRole("status").textContent).toBe("Projeto Supabase configurado.");
  expect(screen.getByRole("heading", { name: "Qual é o seu e-mail?" })).toBeTruthy();
});

it("?etapa=conectar prefere o nome do perfil ao da sessão", async () => {
  localStorage.setItem(
    "orbit.auth.session",
    JSON.stringify({ accessToken: "t", refreshToken: "r", expiresAt: 9999999999, user: { id: "u", email: "a@b.com", username: "da-sessao" } }),
  );
  backend({ get_profile: () => ({ name: "Do Perfil", avatar: null, bio: "" }) });
  mount("/entrar?etapa=conectar");
  await waitFor(() => expect(screen.getByRole("button", { name: "Mudar nome" }).textContent).toBe("Do Perfil"));
});

it("com busca muito rápida a saudação espera o anel fechar", async () => {
  // com o laço ligado e sem quadros, o anel nunca avisa que fechou: vale o teto de 3 s
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  configure();
  reply(session("u1", "isoft@orbit.gg"));
  tauri.on = true;
  const onDone = vi.fn();
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "Date"] });
  mount("/entrar", onDone);
  await login();
  await screen.findByRole("heading", { name: "Que bom te ver, iSoft" });
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(onDone).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(onDone).toHaveBeenCalledTimes(1);
});

it("com movimento reduzido a saudação espera 0,6 s", async () => {
  configure();
  reply(session("u1", "isoft@orbit.gg"));
  tauri.on = true;
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const onDone = vi.fn();
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "Date"] });
  mount("/entrar", onDone);
  await login();
  await screen.findByRole("heading", { name: "Que bom te ver, iSoft" });
  await act(() => vi.advanceTimersByTimeAsync(700));
  expect(onDone).toHaveBeenCalledTimes(1);
});

it("as setas andam pelas contas e pelo formato da foto, com um só no Tab", async () => {
  mount("/entrar?etapa=conectar");
  const radio = (name: RegExp | string) => screen.getByRole("radio", { name }) as HTMLButtonElement;
  expect([radio("Redonda").tabIndex, radio("Quadrada").tabIndex]).toEqual([0, -1]);
  fireEvent.keyDown(radio("Redonda"), { key: "ArrowDown" });
  expect(radio("Quadrada").getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(radio("Quadrada"));
  next();
  await screen.findByRole("radio", { name: /Dudinha/ });
  expect([radio(/iSoft/).tabIndex, radio(/Dudinha/).tabIndex]).toEqual([0, -1]);
  fireEvent.keyDown(radio(/iSoft/), { key: "ArrowUp" });
  expect(radio(/Dudinha/).getAttribute("aria-checked")).toBe("true");
  expect(radio(/Dudinha/).tabIndex).toBe(0);
});

it("a região de status existe antes de o texto mudar", async () => {
  configure();
  reply(session("u1", "isoft@orbit.gg"));
  tauri.on = true;
  let resolve!: () => void;
  backend({ sync_now: () => new Promise<void>((r) => (resolve = r)) });
  mount("/entrar", vi.fn());
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("");
  await login();
  await waitFor(() => expect(status.textContent).toContain("Ligando seus jogos"));
  await act(async () => resolve());
  expect(status.textContent).toContain("Que bom te ver");
});

it("sem conseguir contar os jogos a tela final fica sem número", async () => {
  tauri.on = true;
  backend({
    orbit_games_suggestion: () => SUGGESTION,
    create_orbit_games: () => FOLDER,
    list_games: () => {
      throw "erro";
    },
  });
  mount("/entrar?etapa=conectar");
  next();
  fireEvent.click(await screen.findByRole("radio", { name: /Dudinha/ }));
  next();
  await screen.findByRole("heading", { name: "Tem jogos fora das lojas?" });
  click("Agora não");
  await screen.findByRole("button", { name: "Abrir o Orbit" });
  expect(screen.queryByText(/na sua Biblioteca\./)).toBeNull();
});

it("o perfil da configuração vai também para a nuvem", async () => {
  configure();
  mount("/entrar", vi.fn());
  await toSteam();
  vi.mocked(fetch).mockClear();
  click("Agora não");
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(String(url)).toContain("/rest/v1/profiles?id=eq.u3");
  expect(init?.method).toBe("PATCH");
  expect(JSON.parse(String(init?.body))).toEqual({ username: "iSoft" });
});
