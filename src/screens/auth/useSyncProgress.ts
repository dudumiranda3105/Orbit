import { useCallback, useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { SyncProgress } from "../../lib/services/api";

const START: SyncProgress = { phase: "stores", done: 0, total: 0, error: null };
// Fatia do progresso geral que cada fase ocupa: começo e tamanho.
const SPAN = { stores: [0, 0.15], folders: [0.15, 0.15], steam: [0.3, 0.7], retro: [0.3, 0.7] } as const;

/** Progresso geral da busca, de 0 a 1, que nunca volta. */
export function useSyncProgress(active: boolean) {
  const [info, setInfo] = useState(START);
  const [progress, setProgress] = useState(0);

  const reset = useCallback(() => {
    setInfo(START);
    setProgress(0);
  }, []);

  useEffect(() => {
    if (!active || !isTauri()) return;
    let alive = true;
    const off = listen<SyncProgress>("sync-progress", ({ payload }) => {
      if (!alive) return;
      setInfo(payload);
      if (payload.phase === "idle") return;
      const [from, size] = SPAN[payload.phase];
      const part = payload.total > 0 ? Math.min(1, payload.done / payload.total) : 0;
      setProgress((last) => Math.max(last, from + size * part));
    });
    return () => {
      alive = false;
      void off.then((stop) => stop()).catch(() => {});
    };
  }, [active]);

  return { info, progress, reset };
}
