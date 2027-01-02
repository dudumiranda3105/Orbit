import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Play,
  DownloadSimple,
  GameController,
  BlackHole,
  Button,
  buttonClass,
  ButtonSky,
} from "../../ui";
import { home, type GameDetail } from "../../lib/services/api";
import { relativeDay, formatHours } from "../../lib/utils/format";
import { background } from "../../lib/utils/media";
import { useGamePlay } from "../../lib/hooks/useGamePlay";
import { HomeSystem } from "../../components/home/HomeSystem";
import { ClosedRing } from "../../components/home/ClosedRing";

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

function Banner({ game: g }: { game: GameDetail }) {
  const { install, available, play } = useGamePlay(g);
  const when = heroContextLine(g);

  return (
    <section className="hero hero-home" style={background(g.hero)}>
      <div className="in">
        {when && <p className="when">{when}</p>}
        <h1>{g.name}</h1>
        <div className="btns">
          {available && (
            <Button
              variant="accent"
              disabled={play.isPending}
              onClick={() => play.mutate()}
            >
              {install ? <DownloadSimple /> : <Play weight="fill" />}
              {install ? "Instalar" : "Jogar"}
            </Button>
          )}
          <Link className={buttonClass({ variant: "glass" })} to={"/jogo/" + g.id}>
            Ver conquistas
            <ButtonSky />
          </Link>
        </div>
        {play.error && <div role="alert">{String(play.error)}</div>}
      </div>
      {g.total > 0 && <BlackHole unlocked={g.unlocked} total={g.total} />}
    </section>
  );
}

export function Home() {
  const { data, error, refetch } = useQuery({
    queryKey: ["home"],
    queryFn: home,
    refetchOnMount: "always",
  });

  if (error)
    return (
      <main className="empty-page">
        <p role="alert">{String(error)}</p>
        <Button onClick={() => refetch()}>
          Tentar de novo
        </Button>
      </main>
    );
  if (!data) return <main className="empty-page">Carregando jogos…</main>;
  if (!data.hero)
    return (
      <main className="empty-page">
        <GameController size={56} weight="duotone" />
        <h1>Adicione sua conta Steam ou uma pasta de jogos</h1>
        <Link className={buttonClass({ variant: "accent" })} to="/configuracoes">
          Abrir Configurações
          <ButtonSky />
        </Link>
        <Link to="/biblioteca?adicionar=1">Adicionar um jogo sem loja</Link>
      </main>
    );

  const { hero, continueList } = data;

  return (
    <main id="home">
      <Banner game={hero} key={hero.id} />
      <HomeSystem games={continueList} />
      <ClosedRing games={data.completed ?? []} />
    </main>
  );
}
