import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ImageSquare } from "@phosphor-icons/react";
import { type GameCard, pickImage, updateGame } from "../lib/api";
import { formatHours } from "../lib/format";
import { media } from "../lib/media";
import { ProgressRing } from "./ProgressRing";

function extractSteamAppId(g: GameCard): number | null {
  if (g.steamAppid) return g.steamAppid;
  if (g.cover) {
    const match = g.cover.match(/\/apps\/(\d+)\//);
    if (match) return Number(match[1]);
  }
  return null;
}

export function coverCandidates(g: GameCard): string[] {
  const list: string[] = [];
  if (g.cover) list.push(g.cover);
  const appid = extractSteamAppId(g);
  if (appid) {
    list.push(
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/library_600x900.jpg`,
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/library_capsule.jpg`,
      `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`,
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`,
    );
  }
  return Array.from(new Set(list));
}

export function Cover({
  game: g,
  onChange,
}: {
  game: GameCard;
  onChange?: () => void;
}) {
  const candidates = useMemo(() => coverCandidates(g), [g]);
  const [tryIndex, setTryIndex] = useState(0);
  const [prevKey, setPrevKey] = useState(g.cover ?? "");
  const [error, setError] = useState("");

  if ((g.cover ?? "") !== prevKey) {
    setPrevKey(g.cover ?? "");
    setTryIndex(0);
  }

  const currentSrc = candidates[tryIndex];
  const empty = !currentSrc;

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
            <ImageSquare size={32} />
            Sem capa, escolher imagem
          </button>
        ) : (
          <Link to={"/jogo/" + g.id} aria-label={"Abrir " + g.name}>
            <img
              loading="lazy"
              src={media(currentSrc)}
              alt=""
              onError={() => setTryIndex((i) => i + 1)}
            />
          </Link>
        )}
      </div>
      <Link className="t" to={"/jogo/" + g.id} title={g.name}>
        {g.name}
      </Link>
      <div className="meta">
        {g.total > 0 ? (
          <>
            <ProgressRing progress={g.unlocked / g.total} />
            {g.complete || g.unlocked >= g.total ? (
              <span className="full">Órbita fechada</span>
            ) : (
              <span>
                {g.unlocked}/{g.total}
              </span>
            )}
            <span>{formatHours(g.minutes)}</span>
          </>
        ) : (
          <span>{formatHours(g.minutes)}</span>
        )}
      </div>
      {error && <small role="alert">{error}</small>}
    </article>
  );
}
