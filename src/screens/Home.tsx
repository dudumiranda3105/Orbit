import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import {
  Play,
  DownloadSimple,
  GameController,
  Clock,
  Trophy,
} from "../components/OrbitActionIcons";
import {
  home,
  launchGame,
  installGame,
  type AchievementView,
  type GameCard,
  type GameDetail,
} from "../lib/api";
import {
  relativeDay,
  formatHours,
  formatPct,
  formatShortDate,
} from "../lib/format";
import { media, background } from "../lib/media";
import { Cover, coverCandidates } from "../components/Cover";
import { BlackHole } from "../components/BlackHole";
import { HorizonRim } from "../components/HorizonRim";

function heroContextLine(g: GameDetail): string {
  const hasLast = g.lastPlayed !== null && g.lastPlayed !== undefined;
  const hasTime = g.minutes > 0;
  if (hasLast && hasTime) {
    return `Você jogou ${relativeDay(g.lastPlayed!)}, ${formatHours(g.minutes)} no total`;
  }
  if (hasLast) {
    return `Você jogou ${relativeDay(g.lastPlayed!)}`;
  }
  if (hasTime) {
    return `${formatHours(g.minutes)} no total`;
  }
  return "";
}

function formatRecentDate(ts: number, now = Date.now() / 1000): string {
  const date = new Date(ts * 1000);
  const today = new Date(now * 1000);
  if (date.toDateString() === today.toDateString()) {
    return relativeDay(ts, now);
  }
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return relativeDay(ts, now);
  }
  return formatShortDate(ts, date.getFullYear() !== today.getFullYear());
}

export function Banner({
  game: g,
  detail = false,
  extra,
}: {
  game: GameDetail;
  detail?: boolean;
  extra?: ReactNode;
}) {
  const [broken, setBroken] = useState(false);
  const install = !g.installed && g.sources.includes("steam");
  const play = useMutation({
    mutationFn: () => (install ? installGame(g.id) : launchGame(g.id)),
  });
  const when = !detail ? heroContextLine(g) : "";

  return (
    <section
      className={"hero" + (detail ? " short" : " hero-home")}
      style={background(g.hero)}
    >
      <div className="in">
        {!detail && when && <p className="when">{when}</p>}
        {detail && g.logo && !broken ? (
          <img
            className="glogo"
            src={media(g.logo)}
            alt={g.name}
            onError={() => setBroken(true)}
          />
        ) : (
          <h1>{g.name}</h1>
        )}
        <div className="btns">
          {(g.installed || install) && (
            <button
              className="btn acc"
              disabled={play.isPending}
              onClick={() => play.mutate()}
            >
              {install ? <DownloadSimple /> : <Play weight="fill" />}
              {install ? "Instalar" : "Jogar"}
            </button>
          )}
          {!detail && (
            <Link className="btn glass" to={"/jogo/" + g.id}>
              Ver conquistas
            </Link>
          )}
          {extra}
        </div>
        {play.error && <div role="alert">{String(play.error)}</div>}
      </div>
      {detail ? (
        <div className="stats">
          <div>
            <Clock size={22} aria-hidden="true" />
            <span className="num">{formatHours(g.minutes)}</span>
            <span>jogadas</span>
          </div>
          <div>
            <Trophy size={22} aria-hidden="true" />
            <span className="num">
              {g.unlocked} de {g.total}
            </span>
            <span>conquistas</span>
          </div>
        </div>
      ) : (
        g.total > 0 && <BlackHole unlocked={g.unlocked} total={g.total} />
      )}
    </section>
  );
}

function ClosedOrbitCard({
  game: g,
  index,
}: {
  game: GameCard;
  index: number;
}) {
  const candidates = useMemo(() => coverCandidates(g), [g]);
  const [tryIndex, setTryIndex] = useState(0);
  const [prevKey, setPrevKey] = useState(g.cover ?? "");

  if ((g.cover ?? "") !== prevKey) {
    setPrevKey(g.cover ?? "");
    setTryIndex(0);
  }

  const currentSrc = candidates[tryIndex];

  return (
    <Link className="closed-card" to={"/jogo/" + g.id}>
      <HorizonRim shape="rounded" delay={-(index * 4)}>
        {currentSrc ? (
          <img
            loading="lazy"
            decoding="async"
            src={media(currentSrc)}
            alt={g.name}
            onError={() => setTryIndex((i) => i + 1)}
          />
        ) : (
          <div className="closed-empty" aria-hidden="true">
            {g.name[0]}
          </div>
        )}
      </HorizonRim>
      <b title={g.name}>{g.name}</b>
      <small>
        {g.total} de {g.total}, {formatHours(g.minutes)}
      </small>
    </Link>
  );
}

function RecentUnlockItem({ ach: a }: { ach: AchievementView }) {
  const [imgError, setImgError] = useState(false);
  const hasIcon = Boolean(a.icon) && !imgError;
  const when = a.unlockedAt !== null ? formatRecentDate(a.unlockedAt) : "";
  const hasPct = a.globalPct !== null && a.origin !== "emu";
  const isRare = hasPct && a.globalPct! <= 20;

  return (
    <div className="it">
      {hasIcon ? (
        <img
          className="ico"
          loading="lazy"
          decoding="async"
          src={media(a.icon)}
          alt=""
          onError={() => setImgError(true)}
        />
      ) : (
        <div className="ico fallback" aria-hidden="true">
          <Trophy weight="duotone" />
        </div>
      )}
      <div className="it-main">
        <b>{a.name}</b>
        <small>
          <Link to={"/jogo/" + a.gameId}>{a.gameName}</Link>
        </small>
      </div>
      <div className="r">
        {when && <span className="when-date">{when}</span>}
        {hasPct && (
          <span className={isRare ? "pct rare" : "pct"}>
            {formatPct(a.globalPct!)} dos jogadores
          </span>
        )}
      </div>
    </div>
  );
}

export function Home() {
  const client = useQueryClient();
  const refresh = useCallback(() => {
    void client.invalidateQueries();
  }, [client]);
  const { data, error, refetch } = useQuery({
    queryKey: ["home"],
    queryFn: home,
    refetchOnMount: "always",
  });

  if (error)
    return (
      <main className="empty-page">
        <p role="alert">{String(error)}</p>
        <button className="btn soft" onClick={() => refetch()}>
          Tentar de novo
        </button>
      </main>
    );
  if (!data) return <main className="empty-page">Carregando jogos…</main>;
  if (!data.hero)
    return (
      <main className="empty-page">
        <GameController size={56} weight="duotone" />
        <h1>Adicione sua conta Steam ou uma pasta de jogos</h1>
        <Link className="btn acc" to="/configuracoes">
          Abrir Configurações
        </Link>
        <Link to="/biblioteca?adicionar=1">Adicionar um jogo sem loja</Link>
      </main>
    );

  const { hero, continueList, recent } = data;
  const completedList = data.completed ?? continueList.filter((g) => g.complete);
  const hasCompleted = completedList.length > 0;

  return (
    <main id="home">
      <Banner game={hero} key={hero.id} />
      <div className="home-body">
        <section className="home-continuar">
          <div className="home-hd">
            <h2>Continuar</h2>
            <Link to="/biblioteca">Ver biblioteca</Link>
          </div>
          {continueList.length ? (
            <div className="home-shelf">
              {continueList.slice(0, 7).map((g) => (
                <Cover key={g.id} game={g} onChange={refresh} />
              ))}
            </div>
          ) : (
            <p className="empty-list">
              <Link to="/biblioteca">Abrir biblioteca</Link>
            </p>
          )}
        </section>

        <div className={"home-split" + (hasCompleted ? "" : " single")}>
          {hasCompleted && (
            <section>
              <div className="home-hd">
                <h2>Órbitas fechadas</h2>
              </div>
              <div className="closed">
                {completedList.map((g, idx) => (
                  <ClosedOrbitCard key={g.id} game={g} index={idx} />
                ))}
              </div>
            </section>
          )}

          <section>
            <div className="home-hd">
              <h2>Conquistas recentes</h2>
              <Link to="/conquistas">Ver todas</Link>
            </div>
            {recent.length ? (
              <div className="recent-list">
                {recent.slice(0, 6).map((a) => (
                  <RecentUnlockItem key={a.id} ach={a} />
                ))}
              </div>
            ) : (
              <p className="empty-list">Nenhuma conquista desbloqueada ainda.</p>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
