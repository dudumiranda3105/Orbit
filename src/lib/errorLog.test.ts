// @vitest-environment jsdom
import { it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { installErrorLog } from "./errorLog";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => {}),
  isTauri: () => true,
}));
beforeEach(() => vi.mocked(invoke).mockClear());

it("registra erros da tela e promessas sem tratamento", () => {
  const target = new EventTarget() as unknown as Window;
  installErrorLog(target);

  target.dispatchEvent(
    new ErrorEvent("error", { message: "x", error: new Error("tela quebrou") }),
  );
  expect(invoke).toHaveBeenCalledWith("log_frontend_error", {
    message: expect.stringContaining("tela quebrou"),
  });

  const rejected = new Event("unhandledrejection");
  Object.assign(rejected, { reason: "banco ocupado" });
  target.dispatchEvent(rejected);
  expect(invoke).toHaveBeenLastCalledWith("log_frontend_error", {
    message: "banco ocupado",
  });
});

it("ignora falha de carregamento sem erro nem mensagem", () => {
  const target = new EventTarget() as unknown as Window;
  installErrorLog(target);
  target.dispatchEvent(new Event("error"));
  expect(invoke).not.toHaveBeenCalled();
});
