import { useMemo, useState } from "react";
import type { GameCard } from "../../lib/services/api";
import { coverCandidates } from "./Cover";

/** A capa atual do jogo; `onError` passa para a próxima candidata, como no `Cover`. */
export function useCoverSrc(game: Pick<GameCard, "cover" | "steamAppid">) {
  const candidates = useMemo(() => coverCandidates(game), [game]);
  const [tryIndex, setTryIndex] = useState(0);
  const [prevKey, setPrevKey] = useState(game.cover ?? "");

  if ((game.cover ?? "") !== prevKey) {
    setPrevKey(game.cover ?? "");
    setTryIndex(0);
  }

  return {
    src: candidates[tryIndex] as string | undefined,
    onError: () => setTryIndex((i) => i + 1),
  };
}
