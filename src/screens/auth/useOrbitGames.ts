import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { createOrbitGames, orbitGamesSuggestion, type OrbitGamesSuggestion } from "../../lib/services/api";

/** Depois disso a sugestão conta como indisponível e o passo some. */
const GIVE_UP_MS = 4000;

/** A pasta OrbitGames: o que o backend sugere, o local escolhido e o que já foi criado. */
export function useOrbitGames(active: boolean) {
  const [suggestion, setSuggestion] = useState<OrbitGamesSuggestion | null>(null);
  const [failed, setFailed] = useState(false);
  const [parent, setParent] = useState<string>();
  const [created, setCreated] = useState<string | null>(null);
  const loading = useRef<Promise<OrbitGamesSuggestion | null>>(Promise.resolve(null));

  useEffect(() => {
    if (!active || !isTauri()) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    loading.current = Promise.race([
      orbitGamesSuggestion()
        .then((found) => (found?.path ? found : null))
        .catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), GIVE_UP_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    void loading.current.then((found) => {
      if (!alive) return;
      if (found) setSuggestion(found);
      else setFailed(true);
    });
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [active]);

  /** "Outro local" só guarda a escolha: nada é criado aqui. */
  async function choose() {
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked !== "string" || !picked) return;
    setSuggestion(await orbitGamesSuggestion(picked));
    setParent(picked);
  }

  const folder = created ?? suggestion?.current ?? null;

  async function create() {
    if (folder) return;
    setCreated((await createOrbitGames(parent)).path);
  }

  return {
    /** Sem Tauri ou sem sugestão o passo não existe. */
    available: isTauri() && !failed,
    load: () => loading.current,
    suggestion,
    folder,
    choose,
    create,
  };
}
