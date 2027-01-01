import { useMutation } from "@tanstack/react-query";
import { installGame, launchGame, type GameCard } from "../services/api";

export const playKey = (id: number) => ["play", id];

/** Jogar (instalado), Instalar (Steam não instalado) ou nada. */
export function useGamePlay(g: Pick<GameCard, "id" | "installed" | "sources">) {
  const install = !g.installed && g.sources.includes("steam");
  const play = useMutation({
    mutationKey: playKey(g.id),
    mutationFn: () => (install ? installGame(g.id) : launchGame(g.id)),
  });
  return { install, available: g.installed || install, play };
}
