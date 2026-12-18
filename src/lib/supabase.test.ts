// @vitest-environment jsdom
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  getAuthMode,
  getStoredSession,
  saveCloudProfile,
  saveSupabaseConfig,
  signInWithPassword,
} from "./supabase";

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
  localStorage.clear();
  saveSupabaseConfig({ url: "https://demo.supabase.co", anonKey: "anon" });
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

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
  expect(getAuthMode()).toBe("offline");
});

it("com projeto configurado e sem sessão pede login", () => {
  expect(getAuthMode()).toBe("unauthenticated");
});

it("corpo que não é JSON vira mensagem em português", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response("<html>bad gateway</html>", { status: 502 }));
  await expect(signInWithPassword("a@b.c", "123456")).rejects.toThrow(
    /Supabase/,
  );
  await expect(signInWithPassword("a@b.c", "123456")).rejects.not.toThrow(
    /Unexpected token/,
  );
});
