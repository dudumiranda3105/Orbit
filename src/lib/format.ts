import type { AchievementView, SourceKind } from "./api";

export function sourceLabel(kind: SourceKind | string): string {
  switch (kind) {
    case "steam":
      return "Steam";
    case "steam_family":
      return "Steam família";
    case "epic":
      return "Epic";
    case "gog":
      return "GOG";
    case "emu":
      return "Emulador";
    case "folder":
    case "manual":
      return "Sem loja";
    default:
      return kind;
  }
}

export function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export function formatShortDate(ts: number, withYear = true): string {
  const date = new Date(ts * 1000);
  return date
    .toLocaleDateString(
      "pt-BR",
      withYear
        ? { day: "numeric", month: "short", year: "numeric" }
        : { day: "numeric", month: "short" },
    )
    .replace(/\./g, "")
    .replace(/ de /g, " ");
}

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
export function formatHours(minutes: number) {
  return minutes < 60
    ? minutes + " min"
    : formatCount(Math.floor(minutes / 60)) + " h";
}
export function formatCount(n: number, short = false) {
  return short && n >= 1000
    ? (n / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " mil"
    : n.toLocaleString("pt-BR");
}
export function relativeDay(ts: number, now = Date.now() / 1000) {
  const date = new Date(ts * 1000),
    today = new Date(now * 1000);
  if (date.toDateString() === today.toDateString()) return "hoje";
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "ontem";
  return date
    .toLocaleDateString("pt-BR", {
      weekday: "long",
      day: "numeric",
      month: "long",
    })
    .replace("-feira", "");
}
