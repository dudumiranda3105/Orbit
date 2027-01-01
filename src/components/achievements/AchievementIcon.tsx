import { useState } from "react";
import type { AchievementView } from "../../lib/services/api";
import { media } from "../../lib/utils/media";
import { Trophy } from "../../ui";
import "./AchievementIcon.css";

/** Ícone da conquista; sem imagem, ou se ela falhar, um troféu. */
export function AchievementIcon({
  a,
  size,
}: {
  a: Pick<AchievementView, "icon">;
  size: number;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return a.icon && failed !== a.icon ? (
    <img
      className="ad-icon"
      src={media(a.icon)}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailed(a.icon)}
    />
  ) : (
    <i className="ad-noico" style={{ width: size, height: size }}>
      <Trophy size={size * 0.5} />
    </i>
  );
}
