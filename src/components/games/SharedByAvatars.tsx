import { useState } from "react";
import type { FamilyOwner } from "../../lib/services/api";
import { media } from "../../lib/utils/media";

function OwnerAvatar({
  owner,
  onSelect,
}: {
  owner: FamilyOwner;
  onSelect?: (steamId: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const showImg = Boolean(owner.avatar) && !failed;
  const initial = (owner.name.trim()[0] ?? "?").toUpperCase();
  const content = showImg ? (
    <img
      src={media(owner.avatar!)}
      alt={owner.name}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  ) : (
    <span className="shared-avatar-fallback" aria-hidden="true">
      {initial}
    </span>
  );

  if (onSelect) {
    return (
      <button
        type="button"
        className="shared-avatar clickable"
        title={`Filtrar jogos de ${owner.name}`}
        aria-label={`Filtrar jogos de ${owner.name}`}
        data-tooltip={owner.name}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onSelect(owner.steamId);
        }}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      className="shared-avatar"
      title={owner.name}
      aria-label={owner.name}
      data-tooltip={owner.name}
    >
      {content}
    </span>
  );
}

export function SharedByAvatars({
  owners,
  className = "",
  showCopyBadge = false,
  maxVisible,
  onSelect,
}: {
  owners?: FamilyOwner[];
  className?: string;
  showCopyBadge?: boolean;
  maxVisible?: number;
  onSelect?: (steamId: string) => void;
}) {
  if (!owners || owners.length === 0) return null;
  const visible =
    maxVisible && owners.length > maxVisible
      ? owners.slice(0, maxVisible)
      : owners;
  const hiddenCount = owners.length - visible.length;
  const hiddenNames = owners
    .slice(visible.length)
    .map((o) => o.name)
    .join(", ");
  const allNames = owners.map((o) => o.name).join(", ");
  return (
    <div
      className={"shared-avatars" + (className ? ` ${className}` : "")}
      aria-label="Compartilhado por"
    >
      {showCopyBadge && owners.length > 1 && hiddenCount === 0 && (
        <span
          className="shared-copy-badge"
          title={`${owners.length} cópias: ${allNames}`}
          aria-label={`${owners.length} cópias`}
        >
          ×{owners.length}
        </span>
      )}
      {visible.map((owner) => (
        <OwnerAvatar key={owner.steamId} owner={owner} onSelect={onSelect} />
      ))}
      {hiddenCount > 0 && (
        <span
          className="shared-avatar shared-avatar-more"
          title={`${owners.length} cópias — também: ${hiddenNames}`}
          data-tooltip={`+${hiddenCount}: ${hiddenNames}`}
          aria-label={`Mais ${hiddenCount} pessoas`}
        >
          +{hiddenCount}
        </span>
      )}
    </div>
  );
}
