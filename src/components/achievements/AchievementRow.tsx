import { useState } from "react";
import { Eye, Lock, Trophy } from "../../ui";
import { Link } from "react-router-dom";
import { SourceIcon } from "../shared/SourceIcon";
import type { AchievementView } from "../../lib/services/api";
import { background } from "../../lib/utils/media";
import { rarityLabel, relativeDay, unlockOrigin } from "../../lib/utils/format";

export function AchievementRow({
  ach: a,
  showGame = true,
  showWhen = true,
  compact = false,
  hideLockedDescription = false,
}: {
  ach: AchievementView;
  showGame?: boolean;
  showWhen?: boolean;
  compact?: boolean;
  hideLockedDescription?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const locked = a.unlockedAt === null,
    icon = locked ? a.iconGray || a.icon : a.icon,
    rarity = rarityLabel(a.globalPct, a.origin),
    from = unlockOrigin(a),
    fromText = [from.text, from.before].filter(Boolean).join(". ");
  const maskDesc =
    !compact && locked && (hideLockedDescription || a.hidden) && !revealed && Boolean(a.description);

  return (
    <div className={"ar" + (locked ? " lock" : "")}>
      <div className="ic" style={background(icon)}>
        {!icon && <Trophy />}
      </div>
      <div>
        <b>{a.name}</b>
        {maskDesc ? (
          <div className="d spoiler-row">
            <span className="spoiler-text">{a.hidden ? "Conquista secreta" : "Descrição oculta"}</span>
            <button
              type="button"
              className="spoiler-btn"
              onClick={() => setRevealed(true)}
            >
              <Eye size={13} />
              Revelar
            </button>
          </div>
        ) : (
          <div className="d">{compact ? a.gameName : a.description}</div>
        )}
      </div>
      <div className="r">
        {!compact && (
          <em>
            {!locked && a.origin && (
              <span role="img" aria-label={fromText} title={fromText}>
                <span aria-hidden="true">
                  <SourceIcon kind={a.origin} />
                </span>
              </span>
            )}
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
