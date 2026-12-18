import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CornersIn, Minus, Square, X } from "@phosphor-icons/react";

export function WindowControls({ floating = false }: { floating?: boolean }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    const win = getCurrentWindow();
    void win.isMaximized().then(setMaximized).catch(() => {});
    const unlisten = win.onResized(() => {
      void win.isMaximized().then(setMaximized).catch(() => {});
    });
    return () => {
      void unlisten.then((off) => off()).catch(() => {});
    };
  }, []);

  async function minimize() {
    if (!isTauri()) return;
    await getCurrentWindow().minimize();
  }

  async function toggleMaximize() {
    if (!isTauri()) return;
    const win = getCurrentWindow();
    await win.toggleMaximize();
    setMaximized(await win.isMaximized());
  }

  async function close() {
    if (!isTauri()) return;
    await getCurrentWindow().close();
  }

  return (
    <div
      className={"win-ctl" + (floating ? " floating" : "")}
      data-tauri-drag-region="false"
    >
      <button
        type="button"
        className="win-btn"
        aria-label="Minimizar janela"
        onClick={() => void minimize()}
      >
        <Minus size={14} weight="bold" />
      </button>
      <button
        type="button"
        className="win-btn"
        aria-label={maximized ? "Restaurar janela" : "Maximizar janela"}
        onClick={() => void toggleMaximize()}
      >
        {maximized ? <CornersIn size={13} /> : <Square size={12} />}
      </button>
      <button
        type="button"
        className="win-btn close"
        aria-label="Fechar janela"
        onClick={() => void close()}
      >
        <X size={14} weight="bold" />
      </button>
    </div>
  );
}
