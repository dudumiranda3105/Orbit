import { invoke, isTauri } from "@tauri-apps/api/core";

function describe(reason: unknown): string {
  if (reason instanceof Error) return reason.stack || reason.message;
  return typeof reason === "string" ? reason : "";
}

/** Manda para o arquivo de registro os erros da tela que ninguém tratou. */
export function installErrorLog(target: Window = window) {
  if (!isTauri()) return;
  const send = (message: string) => {
    if (message) void invoke("log_frontend_error", { message }).catch(() => {});
  };
  target.addEventListener("error", (e) =>
    send(describe(e.error) || e.message || ""),
  );
  target.addEventListener("unhandledrejection", (e) =>
    send(describe(e.reason)),
  );
}
