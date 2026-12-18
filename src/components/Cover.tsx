import { useState } from "react";
import { Link } from "react-router-dom";
import { ImageSquare, Trophy } from "@phosphor-icons/react";
import { type GameCard, pickImage, updateGame } from "../lib/api";
import { formatHours } from "../lib/format";
import { media } from "../lib/media";
import { SourceIcon } from "./SourceIcon";
export function Cover({
  game: g,
  onChange,
}: {
  game: GameCard;
  onChange?: () => void;
}) {
  const [failed, setFailed] = useState<string | null>(null),
    [error, setError] = useState("");
  const empty = !g.cover || failed === g.cover;
  async function choose() {
    try {
      const cover = await pickImage("cover", g.id);
      if (cover) {
        await updateGame(g.id, { cover });
        onChange?.();
      }
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <article
      className={
        "c" +
        (!g.installed && g.sources.includes("steam") ? " uninstalled" : "")
      }
    >
      <div className={"art" + (empty ? " empty" : "")}>
        {empty ? (
          <button className="choose" onClick={choose}>
            <ImageSquare size={28} />
            Sem capa, escolher imagem
          </button>
        ) : (
          <Link to={"/jogo/" + g.id} aria-label={"Abrir " + g.name}>
            <img
              loading="lazy"
              src={media(g.cover)}
              alt=""
              onError={() => setFailed(g.cover)}
            />
          </Link>
        )}
        {g.complete && (
          <span className="badge">
            <Trophy weight="fill" />
            100%
          </span>
        )}
      </div>
      <Link className="t" to={"/jogo/" + g.id} title={g.name}>
        {g.name}
      </Link>
      <div className="s">
        {g.sources.map((kind) => (
          <SourceIcon key={kind} kind={kind} />
        ))}
        {formatHours(g.minutes)} · {g.unlocked}/{g.total}
      </div>
      {error && <small role="alert">{error}</small>}
    </article>
  );
}
