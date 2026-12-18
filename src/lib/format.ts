import type { AchievementView } from "./api";

export function formatPct(pct: number) {
  return (
    pct.toLocaleString("pt-BR", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }) + "%"
  );
}

export function rarityLabel(
  pct: number | null,
  origin: AchievementView["origin"],
) {
  if (origin === "emu")
    return { text: "Emulador, sem estatística global", rare: false };
  if (pct === null) return { text: "", rare: false };
  const rare = pct <= 20;
  return {
    text: (rare ? "Rara, " : "") + formatPct(pct) + " dos jogadores",
    rare,
  };
}
