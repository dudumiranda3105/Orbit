// @vitest-environment jsdom
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  ensureFreshSession,
  getAuthMode,
  getStoredSession,
  refreshBackoffSeconds,
  resetRefreshBackoff,
  saveCloudProfile,
  saveSupabaseConfig,
  signInWithPassword,
  signOut,
  syncOrbitAvatarToDiscord,
} from "./supabase";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));

const now = () => Math.floor(Date.now() / 1000);

function putSession(over: Partial<Record<string, unknown>> = {}) {
  localStorage.setItem(
    "orbit.auth.session",
    JSON.stringify({
      accessToken: "old-token",
      refreshToken: "old-refresh",
      expiresAt: now() + 3600,
      user: { id: "u1", email: "a@b.c", username: "a" },
      ...over,
    }),
  );
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

const refreshed = {
  access_token: "new-token",
  refresh_token: "new-refresh",
  expires_in: 3600,
  user: { id: "u1", email: "a@b.c" },
};

beforeEach(() => {
  resetRefreshBackoff();
  localStorage.clear();
  saveSupabaseConfig({ url: "https://demo.supabase.co", anonKey: "anon" });
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("renova a sessão com o refresh token antes de salvar o perfil se o token venceu", async () => {
  putSession({ expiresAt: now() - 10 });
  vi.mocked(fetch)
    .mockResolvedValueOnce(json(refreshed))
    .mockResolvedValueOnce(json([{ id: "u1" }]));
  const res = await saveCloudProfile({ bio: "oi" });
  expect(res.ok).toBe(true);
  const [url1, init1] = vi.mocked(fetch).mock.calls[0];
  expect(String(url1)).toContain("/auth/v1/token?grant_type=refresh_token");
  expect(JSON.parse(String(init1?.body))).toEqual({ refresh_token: "old-refresh" });
  const init2 = vi.mocked(fetch).mock.calls[1][1];
  expect((init2?.headers as Record<string, string>).Authorization).toBe(
    "Bearer new-token",
  );
  expect(getStoredSession()?.refreshToken).toBe("new-refresh");
});

it("ao receber 401 renova e tenta de novo uma vez", async () => {
  putSession();
  vi.mocked(fetch)
    .mockResolvedValueOnce(new Response("{}", { status: 401 }))
    .mockResolvedValueOnce(json(refreshed))
    .mockResolvedValueOnce(json([{ id: "u1" }]));
  const res = await saveCloudProfile({ username: "x" });
  expect(res.ok).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("avisa de forma visível quando o perfil não sobe para a nuvem", async () => {
  putSession();
  const seen = vi.fn();
  window.addEventListener("orbit-cloud-error", seen);
  vi.mocked(fetch).mockResolvedValue(new Response("boom", { status: 500 }));
  const res = await saveCloudProfile({ bio: "oi" });
  window.removeEventListener("orbit-cloud-error", seen);
  expect(res.ok).toBe(false);
  expect(res.error).toMatch(/nuvem/);
  expect(seen).toHaveBeenCalled();
});

it("trata PATCH que não alterou nenhuma linha como falha", async () => {
  putSession();
  vi.mocked(fetch).mockResolvedValue(json([]));
  const res = await saveCloudProfile({ bio: "oi" });
  expect(res.ok).toBe(false);
});

it("não diz conectado com sessão vencida e sem como renovar", () => {
  putSession({ expiresAt: now() - 10, refreshToken: "" });
  expect(getAuthMode()).toBe("unauthenticated");
});

it("limpa a sessão quando o refresh token é recusado", async () => {
  putSession({ expiresAt: now() - 10 });
  vi.mocked(fetch).mockResolvedValue(
    json({ error_description: "Invalid Refresh Token" }, 400),
  );
  const res = await saveCloudProfile({ bio: "oi" });
  expect(res.ok).toBe(false);
  expect(getStoredSession()).toBeNull();
});

it("sem projeto Supabase configurado o app abre direto no modo local", () => {
  localStorage.clear();
  localStorage.removeItem("orbit.supabase.config");
  vi.stubEnv("VITE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
  expect(getAuthMode()).toBe("offline");
});

it("com projeto configurado e sem sessão pede login", () => {
  expect(getAuthMode()).toBe("unauthenticated");
});

it("corpo que não é JSON vira mensagem em português", async () => {
  vi.mocked(fetch).mockImplementation(
    async () => new Response("<html>bad gateway</html>", { status: 502 }),
  );
  const err = await signInWithPassword("a@b.c", "123456").catch((e) => e);
  expect(err.message).toMatch(/Supabase/);
  expect(err.message).not.toMatch(/Unexpected token|body/i);
});

it("5xx na renovação mantém a sessão e avisa", async () => {
  putSession({ expiresAt: now() - 10 });
  const seen = vi.fn();
  window.addEventListener("orbit-cloud-error", seen);
  vi.mocked(fetch).mockImplementation(
    async () => new Response("<html>503</html>", { status: 503 }),
  );
  const res = await saveCloudProfile({ bio: "oi" });
  window.removeEventListener("orbit-cloud-error", seen);
  expect(res.ok).toBe(false);
  expect(res.error).toMatch(/servidor/);
  expect(res.error).not.toMatch(/Entre de novo/);
  expect(getStoredSession()).not.toBeNull();
  expect(seen).toHaveBeenCalled();
});

it("falha de rede na renovação mantém a sessão", async () => {
  putSession({ expiresAt: now() + 5 });
  vi.mocked(fetch).mockRejectedValue(new TypeError("network"));
  await ensureFreshSession();
  expect(getStoredSession()?.refreshToken).toBe("old-refresh");
});

it("429 na renovação mantém a sessão", async () => {
  putSession({ expiresAt: now() - 10 });
  vi.mocked(fetch).mockImplementation(
    async () => new Response('{"msg":"rate limit"}', { status: 429 }),
  );
  await saveCloudProfile({ bio: "oi" });
  expect(getStoredSession()).not.toBeNull();
});

it("renovações simultâneas fazem uma só chamada de rede", async () => {
  putSession({ expiresAt: now() - 10 });
  vi.mocked(fetch).mockImplementation(async () => json(refreshed));
  const [a, b] = await Promise.all([ensureFreshSession(), ensureFreshSession()]);
  expect(a?.accessToken).toBe("new-token");
  expect(b?.accessToken).toBe("new-token");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("renovação em andamento não ressuscita a sessão depois do signOut", async () => {
  putSession({ expiresAt: now() - 10 });
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  vi.mocked(fetch).mockImplementation(async (url) => {
    if (String(url).includes("grant_type=refresh_token")) {
      await gate;
      return json(refreshed);
    }
    return new Response(null, { status: 204 });
  });
  const pending = ensureFreshSession();
  await signOut();
  release();
  expect(await pending).toBeNull();
  expect(getStoredSession()).toBeNull();
});

it("refresh recusado devolve null e não a sessão antiga", async () => {
  putSession({ expiresAt: now() + 30 });
  vi.mocked(fetch).mockImplementation(
    async () => json({ error_description: "Invalid Refresh Token" }, 400),
  );
  expect(await ensureFreshSession()).toBeNull();
});

it("depois de uma falha transitória espera antes de tentar renovar de novo", async () => {
  putSession({ expiresAt: now() - 10 });
  vi.mocked(fetch).mockImplementation(
    async () => new Response("x", { status: 503 }),
  );
  await ensureFreshSession();
  await ensureFreshSession();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("falha transitória que termina depois do signOut não arma espera nem avisa", async () => {
  putSession({ expiresAt: now() - 10 });
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const seen = vi.fn();
  window.addEventListener("orbit-cloud-error", seen);
  vi.mocked(fetch).mockImplementation(async (url) => {
    if (String(url).includes("grant_type=refresh_token")) {
      await gate;
      return new Response("x", { status: 503 });
    }
    return new Response(null, { status: 204 });
  });
  const pending = ensureFreshSession();
  await signOut();
  release();
  await pending;
  window.removeEventListener("orbit-cloud-error", seen);
  expect(seen).not.toHaveBeenCalled();
  expect(refreshBackoffSeconds()).toBe(0);
});

it("401 depois de falha transitória respeita a espera e não chama o refresh", async () => {
  putSession();
  // primeira renovação (forçada pelo 401) falha com 503 e arma a espera
  vi.mocked(fetch).mockImplementation(async (url) =>
    String(url).includes("/rest/v1")
      ? new Response("{}", { status: 401 })
      : new Response("x", { status: 503 }),
  );
  await saveCloudProfile({ bio: "a" });
  const calls = vi.mocked(fetch).mock.calls.length;
  const res = await saveCloudProfile({ bio: "b" });
  const refreshCalls = vi
    .mocked(fetch)
    .mock.calls.filter((c) => String(c[0]).includes("refresh_token")).length;
  expect(refreshCalls).toBe(1);
  expect(res.error).toMatch(/servidor/);
  expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(calls);
});

it("dois 401 simultâneos rotacionam o refresh token uma só vez", async () => {
  putSession();
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (String(url).includes("refresh_token")) return json(refreshed);
    const auth = (init?.headers as Record<string, string>).Authorization;
    return auth === "Bearer new-token"
      ? json([{ id: "u1" }])
      : new Response("{}", { status: 401 });
  });
  await Promise.all([saveCloudProfile({ bio: "a" }), saveCloudProfile({ bio: "b" })]);
  const refreshCalls = vi
    .mocked(fetch)
    .mock.calls.filter((c) => String(c[0]).includes("refresh_token")).length;
  expect(refreshCalls).toBe(1);
});

it.each([true,false])("sessão sem refreshToken expirada ou recusada (%s)", async (expired) => {
  putSession({ expiresAt: now() + (expired ? -10 : 500), refreshToken: "" });
  vi.mocked(fetch).mockResolvedValue(json({},401));
  expect((await saveCloudProfile({ bio: "oi" })).error).toContain("sessão venceu");
});

function mockAvatar(discordRpc: boolean) {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "get_settings") return { discordRpc };
    if (cmd === "read_avatar_file")
      return { bytes: [1], contentType: "image/png", ext: "png", source: "a.png" };
    return null;
  });
}

it("não envia a foto para a nuvem com o Discord desligado", async () => {
  putSession();
  mockAvatar(false);
  await syncOrbitAvatarToDiscord(true);
  expect(fetch).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalledWith("read_avatar_file");
});

it("envia a foto quando a pessoa liga o Discord", async () => {
  putSession();
  mockAvatar(true);
  vi.mocked(fetch)
    .mockResolvedValueOnce(json({}))
    .mockResolvedValueOnce(json([{ id: "u1" }]));
  await syncOrbitAvatarToDiscord(true);
  expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain(
    "/storage/v1/object/avatars/u1/avatar.png",
  );
  expect(invoke).toHaveBeenCalledWith("set_discord_avatar_url", {
    url: expect.stringContaining("/object/public/avatars/u1/avatar.png"),
  });
});
