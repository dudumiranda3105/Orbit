import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { GameCard } from "../../lib/services/api";
import { playTime } from "../../lib/utils/format";
import { media } from "../../lib/utils/media";
import { useLit } from "../../lib/hooks/useLit";
import { useSize } from "../../lib/hooks/useSize";
import { Button, CrownSimple } from "../../ui";
import { useOverview } from "./ProfileActivity";
import { useCoverSrc } from "../games/useCoverSrc";
import "./ProfileFavorites.css";

// Da esquerda para a direita: o número de cada lugar (o 0 é o favorito principal),
// a largura relativa e a altura do topo.
const ORDER = [3, 1, 0, 2, 4];
const UNITS = [0.82, 1, 1.26, 1, 0.82];
const TOPS = [26, 10, 0, 10, 26];
const STAR = "M0-10L1.7-1.7L10 0L1.7 1.7L0 10L-1.7 1.7L-10 0L-1.7-1.7Z";

/** Número de 0 a 1 que se repete para a mesma semente. */
const noise = (i: number) => {
  const v = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
};

type Spot = {
  game: GameCard;
  rank: number;
  x: number;
  y: number;
  w: number;
  h: number;
  sx: number;
  sy: number;
};

/** Cores do jogo atrás da constelação. */
function Nebula({ game, on }: { game: GameCard; on: boolean }) {
  const overview = useOverview();
  const cover = useCoverSrc(game);
  const [failed, setFailed] = useState<string | null>(null);
  const wide = overview.data?.games.find((g) => g.id === game.id)?.hero;
  const hero = wide && wide !== failed ? wide : null;
  const src = hero ?? cover.src;
  return src ? (
    <img
      className={"pf-nebula" + (on ? " on" : "")}
      src={media(src)}
      alt=""
      onError={() => (hero ? setFailed(hero) : cover.onError())}
    />
  ) : null;
}

function Card({
  spot: { game, rank, x, y, w, h },
  on,
  select,
  onPin,
  pinning,
}: {
  spot: Spot;
  on: boolean;
  select: () => void;
  onPin?: (gameId: number, rank: number) => void;
  pinning: boolean;
}) {
  const cover = useCoverSrc(game);
  const props = {
    className: "pf-fav" + (on ? " on" : ""),
    style: { left: x, top: y, width: w },
    onPointerEnter: select,
    onFocus: select,
  };
  const inside = (
    <>
      {cover.src ? (
        <img src={media(cover.src)} alt="" style={{ height: h }} onError={cover.onError} />
      ) : (
        <span className="pf-fav-empty" style={{ height: h }}>
          {game.name}
        </span>
      )}
      {rank === 0 && <CrownSimple className="pf-crown" weight="fill" size={26} />}
    </>
  );
  return onPin ? (
    <button
      type="button"
      {...props}
      disabled={pinning}
      aria-label={`Fixar ${game.name}${rank === 0 ? " como favorito principal" : ""}`}
      onClick={() => onPin(game.id, rank + 1)}
    >
      {inside}
      <span className="pf-pin" aria-hidden="true">
        Fixar
      </span>
    </button>
  ) : (
    <Link
      to={"/jogo/" + game.id}
      {...props}
      aria-label={[`${rank + 1}º favorito`, game.name, playTime(game)].filter(Boolean).join(", ")}
    >
      {inside}
    </Link>
  );
}

/** Capas com uma constelação embaixo; a luz corre do nº 1 até o escolhido. */
function Constellation({
  games,
  onPin,
  pinning,
}: {
  games: GameCard[];
  onPin?: (gameId: number, rank: number) => void;
  pinning: boolean;
}) {
  const [ref, width] = useSize<HTMLDivElement>(860);
  const [picked, setPicked] = useState(0);
  const on = picked < games.length ? picked : 0;

  const gap = Math.round(width * 0.027);
  // A medida de um lugar é sempre a de 5: com menos jogos o grupo só fica centralizado.
  const unit = (width - gap * 4) / UNITS.reduce((a, b) => a + b);
  const places = ORDER.map((rank, i) => ({ rank, w: unit * UNITS[i], y: TOPS[i] })).filter(
    (p) => p.rank < games.length,
  );
  let x = (width - places.reduce((sum, p) => sum + p.w + gap, -gap)) / 2;
  const spots: Spot[] = places.map(({ rank, w, y }) => {
    const h = w * 1.5;
    const spot = { game: games[rank], rank, x, y, w, h, sx: x + w / 2, sy: y + h + 34 };
    x += w + gap;
    return spot;
  });

  const height = Math.max(...spots.map((s) => s.sy)) + 82;
  const path = (list: Spot[]) =>
    list.map((s, i) => `${i ? "L" : "M"}${s.sx.toFixed(1)} ${s.sy.toFixed(1)}`).join("");
  // Cartões e nomes no DOM do 1º ao 5º, para o Tab e o leitor de tela.
  const ranked = [...spots].sort((a, b) => a.rank - b.rank);
  const main = spots.findIndex((s) => s.rank === 0);
  const chosen = spots.findIndex((s) => s.rank === on);
  const way =
    chosen < main ? spots.slice(chosen, main + 1).reverse() : spots.slice(main, chosen + 1);
  // Estrelas menores presas à linha, para parecer um mapa do céu.
  const twigs = spots.slice(0, -1).map((s, i) => {
    const next = spots[i + 1];
    const mx = s.x + s.w + gap / 2;
    const my = s.sy + ((next.sy - s.sy) * (mx - s.sx)) / (next.sx - s.sx);
    return { mx, my, ex: mx + (noise(i + 20) - 0.5) * gap * 0.5, ey: my - 30 - noise(i + 9) * 26 };
  });
  const dust = Array.from({ length: 90 }, (_, i) => ({
    i,
    x: noise(i + 40) * width,
    y: height * 0.52 + noise(i + 140) * height * 0.5,
  })).filter(
    (d) =>
      !spots.some((s) => Math.abs(d.x - s.sx) < s.w * 0.6 && d.y > s.sy - 24 && d.y < s.sy + 82),
  );

  return (
    <div className="pf-sky" ref={ref} style={{ height }} data-reveal="">
      {spots.map((s) => (
        <Nebula key={s.game.id} game={s.game} on={s.rank === on} />
      ))}
      <svg width={width} height={height} aria-hidden="true">
        {dust.map((d) => (
          <circle
            key={d.i}
            className="pf-dust"
            cx={d.x}
            cy={d.y}
            r={0.5 + noise(d.i + 240) * 0.9}
            style={{ opacity: 0.12 + noise(d.i + 340) * 0.45 }}
          />
        ))}
        {twigs.map((t, i) => (
          <g key={i} className="pf-twig">
            <path d={`M${t.mx} ${t.my}L${t.ex} ${t.ey}`} />
            <circle cx={t.mx} cy={t.my} r={1.8} />
            <circle cx={t.ex} cy={t.ey} r={2.2} />
          </g>
        ))}
        <path className="pf-line" d={path(spots)} pathLength={1} />
        {on !== 0 && <path key={on} className="pf-run" d={path(way)} pathLength={1} />}
        {spots.map((s) => (
          <g
            key={s.game.id}
            transform={`translate(${s.sx} ${s.sy})`}
            className={"pf-node" + (s.rank === on ? " on" : "")}
          >
            <circle className="pf-halo" r={15} />
            <path className="pf-star" d={STAR} />
          </g>
        ))}
      </svg>
      {ranked.map((s) => (
        <Card
          key={s.game.id}
          spot={s}
          on={s.rank === on}
          select={() => setPicked(s.rank)}
          onPin={onPin}
          pinning={pinning}
        />
      ))}
      {ranked.map((s) => (
        <p
          key={s.game.id}
          className={s.rank === on ? "on" : ""}
          style={{ left: s.sx, top: s.sy + 29, width: s.w + gap * 0.7 }}
        >
          <b>{s.game.name}</b>
          {playTime(s.game) && <span>{playTime(s.game)}</span>}
        </p>
      ))}
    </div>
  );
}

export function ProfileFavorites({
  favorites,
  games,
  gamesError,
  onRetry,
  onEdit,
  onPin,
  pinning,
  error,
}: {
  favorites: GameCard[];
  /** Todos os jogos, para sugerir; `undefined` enquanto carregam. */
  games: GameCard[] | undefined;
  gamesError: unknown;
  onRetry: () => void;
  onEdit: () => void;
  onPin: (gameId: number, rank: number) => void;
  pinning: boolean;
  error: unknown;
}) {
  const root = useRef<HTMLElement>(null);
  const suggestions = favorites.length
    ? []
    : [...(games ?? [])].sort((a, b) => b.minutes - a.minutes).slice(0, 5);
  const shown = favorites.length ? favorites.slice(0, 5) : suggestions;
  useLit(root, shown.length);
  return (
    <section className="pf-favs" ref={root}>
      <h2>Favoritos</h2>
      {shown.length > 0 ? (
        <>
          <Constellation
            games={shown}
            onPin={favorites.length ? undefined : onPin}
            pinning={pinning}
          />
          {!favorites.length && (
            <p className="pf-note">
              Mostrando os seus mais jogados como sugestão. Clique pra fixar.
            </p>
          )}
          {error ? <p role="alert">{String(error)}</p> : null}
        </>
      ) : games ? (
        <button type="button" className="pf-invite" onClick={onEdit}>
          <CrownSimple size={22} weight="fill" />
          <span>
            <b>Escolha seus 5 jogos favoritos</b>
            <span>Destaque os jogos que mais marcaram você.</span>
          </span>
        </button>
      ) : gamesError ? (
        <div className="pf-note" role="alert">
          {String(gamesError)}{" "}
          <Button size="sm" onClick={onRetry}>
            Tentar de novo
          </Button>
        </div>
      ) : (
        <p className="pf-note">Carregando jogos…</p>
      )}
    </section>
  );
}
