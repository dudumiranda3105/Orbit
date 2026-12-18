import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Play, DownloadSimple, GameController } from "@phosphor-icons/react";
import { home, launchGame, installGame, type GameDetail } from "../lib/api";
import { relativeDay, formatHours, formatCount } from "../lib/format";
import { media, background } from "../lib/media";
import { Cover } from "../components/Cover";
import { Heatmap } from "../components/Heatmap";
import { AchievementRow } from "../components/AchievementRow";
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
  const left = g.total - g.unlocked;
  return (
    <section
      className={"hero" + (detail ? " short" : "")}
      style={background(g.hero)}
    >
      <div className="in">
        {g.logo && !broken ? (
          <img
            className="glogo"
            src={media(g.logo)}
            alt={g.name}
            onError={() => setBroken(true)}
          />
        ) : (
          <h1>{g.name}</h1>
        )}
        {!detail && (
          <p>
            {g.lastPlayed
              ? "Você jogou " + relativeDay(g.lastPlayed) + ". "
              : ""}
            {g.complete
              ? "Todas as conquistas desbloqueadas."
              : left > 0
                ? left === 1
                  ? "Falta 1 conquista pra completar."
                  : "Faltam " + left + " conquistas pra completar."
                : ""}
          </p>
        )}
        <div className="btns">
          {(g.installed || install) && (
            <button
              className={"btn " + (detail ? "acc" : "white")}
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
      <div className="stats">
        <div>
          <span className="num">{formatHours(g.minutes)}</span>
          <span>jogadas</span>
        </div>
        <div>
          <span className="num">
            {g.unlocked} de {g.total}
          </span>
          <span>conquistas</span>
        </div>
      </div>
    </section>
  );
}
export function Home() {
  const client = useQueryClient();
  const { data, error, refetch } = useQuery({
    queryKey: ["home"],
    queryFn: home,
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
  const { hero, card, continueList, recent } = data;
  return (
    <main id="home">
      <Banner game={hero} key={hero.id} />
      <section className="shelf">
        <h2>Continuar</h2>
        <div className="row">
          {continueList.length ? (
            continueList.map((g) => (
              <Cover
                key={g.id}
                game={g}
                onChange={() => client.invalidateQueries()}
              />
            ))
          ) : (
            <Link to="/biblioteca">Abrir biblioteca</Link>
          )}
        </div>
      </section>
      <section className="wrap overview">
        <div className="card">
          <div className="who">
            <div className="av" style={background(card.avatar)}>
              {!card.avatar && card.name[0]}
            </div>
            <h3>{card.name}</h3>
          </div>
          <div className="nums">
            {[
              [formatHours(card.yearMinutes), "em " + new Date().getFullYear()],
              [formatCount(card.achievements), "conquistas"],
              [formatCount(card.complete), "jogos 100%"],
            ].map(([n, label]) => (
              <div key={label}>
                <span className="num">{n}</span>
                <span>{label}</span>
              </div>
            ))}
          </div>
          <div className="lbl">Atividade nas últimas 20 semanas</div>
          <Heatmap days={card.activity} />
          <Link className="more" to="/perfil">
            Ver perfil completo
          </Link>
        </div>
        <div className="card">
          <div className="hd">
            <h2>Conquistas recentes</h2>
            <Link to="/conquistas">Ver todas</Link>
          </div>
          {recent.length ? (
            recent.slice(0, 5).map((a) => <AchievementRow key={a.id} ach={a} />)
          ) : (
            <p>Nenhuma conquista desbloqueada ainda.</p>
          )}
        </div>
      </section>
    </main>
  );
}
