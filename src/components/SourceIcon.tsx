import { GameController, FolderSimple } from "./OrbitActionIcons";
import { siSteam, siEpicgames, siGogdotcom } from "simple-icons";
import type { SourceKind } from "../lib/api";

export function SourceIcon({
  kind,
  size = 18,
}: {
  kind: SourceKind;
  size?: number;
}) {
  if (kind === "emu" || kind === "folder" || kind === "manual") {
    const Icon = {
      emu: GameController,
      folder: FolderSimple,
      manual: FolderSimple,
    }[kind];
    return (
      <Icon
        size={size}
        weight="fill"
        aria-label={
          kind === "emu" ? "Emulador" : kind === "folder" ? "Pasta" : "Manual"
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
