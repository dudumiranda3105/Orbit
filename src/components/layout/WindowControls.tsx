import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CornersIn, Minus, Square, X } from "@phosphor-icons/react";

export function WindowControls({ floating = false }: { floating?: boolean }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    document.body.classList.toggle("win-max", maximized);
  }, [maximized]);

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

  function close() {
    if (!isTauri()) return;
    window.dispatchEvent(new CustomEvent("orbit-request-close"));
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
        <Minus size={16} weight="bold" />
      </button>
      <button
        type="button"
        className="win-btn"
        aria-label={maximized ? "Restaurar janela" : "Maximizar janela"}
        onClick={() => void toggleMaximize()}
      >
        {maximized ? <CornersIn size={15} /> : <Square size={14} />}
      </button>
      <button
        type="button"
        className="win-btn close"
        aria-label="Fechar janela"
        onClick={() => void close()}
      >
        <X size={16} weight="bold" />
      </button>
    </div>
  );
}
