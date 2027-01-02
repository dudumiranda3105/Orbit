import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutationState, useQuery } from "@tanstack/react-query";
import { getGame, type GameCard } from "../../lib/services/api";
import { capitalize, playTime } from "../../lib/utils/format";
import { media } from "../../lib/utils/media";
import { playKey, useGamePlay } from "../../lib/hooks/useGamePlay";
import { Button, DownloadSimple, Play } from "../../ui";
import { useOverview } from "./ProfileActivity";
import { useCoverSrc } from "../games/useCoverSrc";
import "./ProfileStage.css";

const MAX_GAMES = 5;

/** Fundo do palco: a arte larga do jogo ou, sem ela, a capa. */
function Art({ game, on }: { game: GameCard; on: boolean }) {
  const overview = useOverview();
  const known = overview.data?.games.find((g) => g.id === game.id);
  // Fora do resumo (sem tempo nem conquista), a arte vem do jogo, só do escolhido.
  const detail = useQuery({
    queryKey: ["game", game.id],
    queryFn: async () => (await getGame(game.id)) ?? null,
    enabled: on && !overview.isPending && !known,
  });
  const cover = useCoverSrc(game);
  const [failed, setFailed] = useState<string | null>(null);
  const wide = known?.hero ?? detail.data?.hero;
  const hero = wide && wide !== failed ? wide : null;
  const src = hero ?? cover.src;
  return src ? (
    <img
      className={"pf-stage-art" + (on ? " on" : "")}
      src={media(src)}
      alt=""
      onError={() => (hero ? setFailed(hero) : cover.onError())}
    />
  ) : null;
}

function Thumb({ game, on, pick }: { game: GameCard; on: boolean; pick: () => void }) {
  const cover = useCoverSrc(game);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={game.name}
      onPointerEnter={pick}
      onFocus={pick}
      onClick={pick}
    >
      {cover.src ? (
        <img src={media(cover.src)} alt="" onError={cover.onError} />
      ) : (
        <span>{game.name.charAt(0).toUpperCase()}</span>
      )}
    </button>
  );
}

function Info({ game: g, playing }: { game: GameCard; playing: boolean }) {
  const { install, available, play } = useGamePlay(g);
  // Pendente e erro vêm do cache, por jogo: trocar de miniatura não os perde.
  const states = useMutationState({
    filters: { mutationKey: playKey(g.id), exact: true },
    select: (mutation) => mutation.state,
  });
  const last = states[states.length - 1];
  const progress =
    g.total === 0
      ? ""
      : g.unlocked >= g.total
        ? ", órbita fechada"
        : `, ${g.unlocked} de ${g.total} conquistas`;
  const time = playTime(g);
  const line = time ? `${time} no total${progress}` : capitalize(progress.slice(2));
  return (
    <div className="pf-stage-game">
      <h2>{playing ? "Jogando agora" : "Jogado recentemente"}</h2>
      <Link to={"/jogo/" + g.id} className="pf-stage-name">
        {g.name}
      </Link>
      {line && <p>{line}</p>}
      {available && (
        <Button variant="accent" disabled={last?.status === "pending"} onClick={() => play.mutate()}>
          {install ? <DownloadSimple size={15} /> : <Play size={15} weight="fill" />}
          {install ? "Instalar" : "Jogar"}
        </Button>
      )}
      {last?.error && <p role="alert">{String(last.error)}</p>}
    </div>
  );
}

/** Jogando agora, com os recentes dentro. */
export function ProfileStage({
  playingNow,
  recent,
}: {
  playingNow: GameCard | null;
  recent: GameCard[];
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const games = [...(playingNow ? [playingNow] : []), ...recent.filter((g) => g.id !== playingNow?.id)]
    .slice(0, MAX_GAMES);
  const game = games.find((g) => g.id === picked) ?? games[0];
  if (!game) return null;
  return (
    <section className="pf-stage" aria-label="Jogando agora e jogos recentes">
      {games.map((g) => (
        <Art key={g.id} game={g} on={g.id === game.id} />
      ))}
      <i className="pf-stage-shade" />
      <Info key={game.id} game={game} playing={game.id === playingNow?.id} />
      <div className="pf-stage-rail" role="group" aria-label="Jogos recentes">
        {games.map((g) => (
          <Thumb key={g.id} game={g} on={g.id === game.id} pick={() => setPicked(g.id)} />
        ))}
      </div>
    </section>
  );
}
