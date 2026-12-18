import { Lock, Trophy } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { SourceIcon } from "./SourceIcon";
import type { AchievementView } from "../lib/api";
import { background } from "../lib/media";
import { rarityLabel, relativeDay } from "../lib/format";
export function AchievementRow({
  ach: a,
  showGame = true,
  showWhen = true,
  compact = false,
}: {
  ach: AchievementView;
  showGame?: boolean;
  showWhen?: boolean;
  compact?: boolean;
}) {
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
        <div className="d">{compact ? a.gameName : a.description}</div>
      </div>
      <div className="r">
        {!compact && (
          <em>
            {!locked && a.origin && <SourceIcon kind={a.origin} />}
            {showGame && (
              <Link className="g" to={"/jogo/" + a.gameId} title={a.gameName}>
                {a.gameName}
              </Link>
            )}
            {locked ? (
              <Lock className="lk" aria-label="Bloqueada" />
            ) : (
              showWhen &&
              a.unlockedAt !== null && (
                <span className="w">
                  {(showGame ? "· " : "") + relativeDay(a.unlockedAt)}
                </span>
              )
            )}
          </em>
        )}
        <span className={rarity.rare ? "rare" : ""}>{rarity.text}</span>
      </div>
    </div>
  );
}
