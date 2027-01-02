import { PlanetPlus, GameController, FolderSimple } from "../../ui";
import { siSteam, siEpicgames, siGogdotcom } from "simple-icons";
import type { SourceKind } from "../../lib/services/api";

export function SourceIcon({
  kind,
  size = 18,
}: {
  kind: SourceKind;
  size?: number;
}) {
  if (kind === "retro" || kind === "emu" || kind === "folder" || kind === "manual") {
    const Icon = {
      retro: GameController,
      emu: FolderSimple,
      folder: FolderSimple,
      manual: PlanetPlus,
    }[kind];
    return (
      <Icon
        size={size}
        weight="fill"
        aria-label={
          { retro: "Emulador", emu: "Sem loja", folder: "Pasta", manual: "Manual" }[kind]
        }
      />
    );
  }
  const icon = {
    steam: siSteam,
    steam_family: siSteam,
    epic: siEpicgames,
    gog: siGogdotcom,
  }[kind];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role="img"
      aria-label={icon.title}
    >
      <path fill="currentColor" d={icon.path} />
    </svg>
  );
}
