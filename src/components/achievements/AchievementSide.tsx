import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import type { AchievementView, NearGame, OverviewGame } from "../../lib/services/api";
import { formatPct } from "../../lib/utils/format";
import { media } from "../../lib/utils/media";
import { useGamePlay } from "../../lib/hooks/useGamePlay";
import { Button, DownloadSimple, Play } from "../../ui";
import { AchievementIcon } from "./AchievementIcon";
import { useCoverSrc } from "../games/useCoverSrc";
import "./AchievementSide.css";

const STICKY_TOP = "calc(var(--orbit-header-height) + 18px)";
const ARC = "M2 19Q100 -9 198 19";
const HOVER_DELAY = 70;

/** Hero do jogo; se falhar, a capa; se nada, fica o fundo escuro. */
function RowArt({ game }: { game: OverviewGame }) {
  const cover = useCoverSrc(game);
  const [failed, setFailed] = useState<string | null>(null);
  const hero = game.hero && game.hero !== failed ? game.hero : null;
  return (
    <span className="as-f-art" aria-hidden="true">
      {hero ? (
        <img src={media(hero)} alt="" onError={() => setFailed(hero)} />
      ) : (
        cover.src && <img src={media(cover.src)} alt="" onError={cover.onError} />
      )}
    </span>
  );
}

function NearRow({
  near,
  game,
  on,
  hideSpoilers,
  onHover,
  onPick,
}: {
  near: NearGame;
  game: OverviewGame;
  on: boolean;
  hideSpoilers: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  const { install, available, play } = useGamePlay({
    id: game.id,
    installed: near.installed,
    sources: near.steam ? ["steam"] : [],
  });
  const left = game.total - game.unlocked;
  return (
    <div className={"as-f-row" + (on ? " on" : "")} onMouseMove={onHover}>
      <RowArt game={game} />
      <button
        type="button"
        className="as-f-top"
        aria-expanded={on}
        aria-label={`${game.name}, ${left === 1 ? "falta 1 conquista" : `faltam ${left} conquistas`}`}
        onClick={onPick}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && onPick()}
      >
        <span className="as-f-n">{left}</span>
        <span className="as-f-t">
          <b>{game.name}</b>
          <small>
            {game.unlocked} de {game.total}
          </small>
          <svg viewBox="0 0 200 22" aria-hidden="true">
            <path d={ARC} />
            <path
              className="as-f-pr"
              d={ARC}
              pathLength={100}
              strokeDasharray={`${(game.unlocked / game.total) * 100} 101`}
            />
          </svg>
        </span>
      </button>
      <div className="as-f-more" inert={!on}>
        <div>
          <div className="as-f-in">
            <ul>
              {near.next.map((a, i) => {
                const pct = a.globalPct ? `${formatPct(a.globalPct)} dos jogadores têm` : "";
                const text = a.hidden
                  ? "Conquista secreta"
                  : hideSpoilers
                    ? pct || (a.description && "Descrição oculta")
                    : a.description || pct;
                return (
                  <li key={a.id} style={{ "--as-i": i } as CSSProperties}>
                    <AchievementIcon a={a} size={36} />
                    <span>
                      <b>{a.name}</b>
                      {text && <small>{text}</small>}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="as-f-act">
              {available && (
                <Button
                  size="sm"
                  variant="accent"
                  disabled={play.isPending}
                  onClick={() => play.mutate()}
                >
                  {install ? <DownloadSimple size={14} /> : <Play size={14} weight="fill" />}
                  {install ? "Instalar" : "Jogar"}
                </Button>
              )}
              <Link to={`/jogo/${game.id}`}>Ver jogo</Link>
              {play.error && (
                <span role="alert" title={String(play.error)}>
                  {String(play.error)}
                </span>
              )}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Os jogos mais perto de fechar: a linha sob o mouse abre e a arte dele surge no fundo. */
function Near({ near, games }: { near: NearGame[]; games: Map<number, OverviewGame> }) {
  const [picked, setPicked] = useState<number | null>(null);
  // A mesma chave do botão Anti-spoiler da página do jogo.
  const [hideSpoilers] = useState(
    () => localStorage.getItem("orbit.achievements.hideSpoilers") === "1",
  );
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const rows = near.flatMap((n) => {
    const game = games.get(n.gameId);
    return game ? [{ near: n, game }] : [];
  });
  if (!rows.length) return null;
  const open = rows.some((r) => r.game.id === picked) ? picked : rows[0].game.id;
  const pick = (id: number) => {
    clearTimeout(timer.current);
    setPicked(id);
  };
  return (
    <section className="as-f" aria-label="Falta pouco">
      <h2>Falta pouco</h2>
      <div className="as-f-list" onMouseLeave={() => clearTimeout(timer.current)}>
        {rows.map(({ near, game }) => (
          <NearRow
            key={game.id}
            near={near}
            game={game}
            on={game.id === open}
            hideSpoilers={hideSpoilers}
            onPick={() => pick(game.id)}
            onHover={() => {
              clearTimeout(timer.current);
              if (game.id !== open) timer.current = setTimeout(() => setPicked(game.id), HOVER_DELAY);
            }}
          />
        ))}
      </div>
    </section>
  );
}

export function AchievementSide({
  near,
  games,
  rarest,
}: {
  near: NearGame[];
  games: Map<number, OverviewGame>;
  rarest: AchievementView[];
}) {
  const ref = useRef<HTMLElement>(null);
  // Coluna mais alta que a janela: gruda pelo fim, para dar para ver tudo.
  useEffect(() => {
    const el = ref.current;
    const scroller = el?.closest<HTMLElement>(".app-window");
    if (!el || !scroller || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      el.style.top = `min(${STICKY_TOP}, ${scroller.clientHeight - el.offsetHeight - 32}px)`;
    };
    const observer = new ResizeObserver(fit);
    observer.observe(scroller);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <aside className="as-side" ref={ref}>
      <Near near={near} games={games} />
      {rarest.length > 0 && (
        <>
          <h2>Suas mais raras</h2>
          {rarest.map((a) => (
            <Link to={`/jogo/${a.gameId}`} className="as-rr" key={a.id}>
              <AchievementIcon a={a} size={44} />
              <span>
                <b>{a.name}</b>
                <small>{a.gameName}</small>
              </span>
              <strong>{formatPct(a.globalPct!)}</strong>
            </Link>
          ))}
        </>
      )}
    </aside>
  );
}
