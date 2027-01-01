import { useState } from "react";
import type { FamilyOwner } from "../../lib/services/api";
import { media } from "../../lib/utils/media";

export function isAlsoMine(owners: FamilyOwner[] | undefined, ownSteamId?: string | null) {
  return Boolean(ownSteamId) && Boolean(owners?.some((o) => o.steamId === ownSteamId));
}

/** Até 5 fotos cabem no card; acima disso ficam 3 e o "+N". */
export function splitCrew(owners: FamilyOwner[]) {
  const shown = owners.length > 5 ? 3 : owners.length;
  return { visible: owners.slice(0, shown), rest: owners.slice(shown) };
}

function Member({
  owner,
  onSelect,
}: {
  owner: FamilyOwner;
  onSelect?: (steamId: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const content = (
    <>
      <span className="hc-crew-face" aria-hidden="true">
        {owner.avatar && !failed ? (
          <img
            src={media(owner.avatar)}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
          />
        ) : (
          (owner.name.trim()[0] ?? "?").toUpperCase()
        )}
      </span>
      <span className="hc-crew-name" aria-hidden="true">
        {owner.name}
      </span>
    </>
  );

  return onSelect ? (
    <button
      type="button"
      className="hc-crew-member"
      aria-label={`Filtrar jogos de ${owner.name}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onSelect(owner.steamId);
      }}
    >
      {content}
    </button>
  ) : (
    <span className="hc-crew-member" role="img" aria-label={owner.name} tabIndex={0}>
      {content}
    </span>
  );
}

export function CoverCrew({
  owners,
  onSelect,
}: {
  owners: FamilyOwner[];
  onSelect?: (steamId: string) => void;
}) {
  const { visible, rest } = splitCrew(owners);
  const restNames = rest.map((o) => o.name).join(", ");
  return (
    <div className="hc-crew" role="group" aria-label="Compartilhado por">
      {visible.map((owner) => (
        <Member key={owner.steamId + owner.avatar} owner={owner} onSelect={onSelect} />
      ))}
      {rest.length > 0 && (
        <span className="hc-crew-more" role="img" title={restNames} aria-label={restNames}>
          +{rest.length}
        </span>
      )}
    </div>
  );
}
