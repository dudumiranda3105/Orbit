import { Link } from "react-router-dom";
import { AchievementIcon } from "../achievements/AchievementIcon";
import { datedUnlocks, daysAgo } from "../achievements/achievementYear";
import { useTimeline } from "./ProfileActivity";
import "./ProfileRecent.css";

function when(ts: number) {
  const date = new Date(ts * 1000);
  const ago = daysAgo(date);
  if (ago < 1) return "hoje";
  if (ago < 2) return "ontem";
  if (ago < 7) return `há ${ago} dias`;
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return "em " + date.toLocaleDateString("pt-BR", { day: "numeric", month: "long", year });
}

export function ProfileRecent() {
  const { data, isError } = useTimeline();
  const list = data
    ? datedUnlocks(data)
        .sort((a, b) => b.unlockedAt - a.unlockedAt)
        .slice(0, 5)
    : null;
  return (
    <section className="pf-recent">
      <header>
        <h2>Conquistas recentes</h2>
        <Link to="/conquistas">Ver todas</Link>
      </header>
      {!list ? (
        <p className="pf-note">
          {isError ? "Não consegui carregar suas conquistas." : "Carregando conquistas…"}
        </p>
      ) : list.length > 0 ? (
          <ul>
            {list.map((a) => (
              <li key={a.id}>
                <Link to={`/jogo/${a.gameId}`}>
                  <AchievementIcon a={a} size={46} />
                  <span>
                    <b>{a.name}</b>
                    <span>
                      {a.gameName}, {when(a.unlockedAt)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
      ) : (
        <p className="pf-note">Suas próximas conquistas desbloqueadas aparecem aqui.</p>
      )}
    </section>
  );
}
