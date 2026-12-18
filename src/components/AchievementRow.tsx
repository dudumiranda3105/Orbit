import { Lock, Trophy } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { SourceIcon } from "./SourceIcon";
import type { AchievementView } from "../lib/api";
import { background } from "../lib/media";
import { rarityLabel, relativeDay } from "../lib/format";
export function AchievementRow({ ach: a }: { ach: AchievementView }) {
  const locked = a.unlockedAt === null,
    icon = locked ? a.iconGray || a.icon : a.icon,
    rarity = rarityLabel(a.globalPct, a.origin);
  return (
    <div className={"ar" + (locked ? " lock" : "")}>
      <div className="ic" style={background(icon)}>
        {!icon && <Trophy />}
      </div>
      <div>
        <b>{a.name}</b>
        <div className="d">{a.description}</div>
      </div>
      <div className="r">
        <em>
          {a.origin && <SourceIcon kind={a.origin} />}
          <Link to={"/jogo/" + a.gameId}>{a.gameName}</Link>
          {locked ? (
            <Lock aria-label="Bloqueada" />
          ) : (
            " · " + relativeDay(a.unlockedAt!)
          )}
        </em>
        <span className={rarity.rare ? "rare" : ""}>{rarity.text}</span>
      </div>
    </div>
  );
}
