import type { AchievementView, SourceKind } from "../services/api";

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
    case "retro":
      return "Emulador";
    case "emu":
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
  if (pct === null)
    return { text: origin === "emu" ? "Sem estatística global" : "", rare: false };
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
/** Vazio quando o tempo é desconhecido: o RetroAchievements não diz quanto se jogou. */
export function playTime(g: { sources: SourceKind[]; minutes: number }) {
  const unknown = g.minutes === 0 && g.sources.length > 0 && g.sources.every((s) => s === "retro");
  return unknown ? "" : formatHours(g.minutes);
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
/** "4 de novembro de 2026" */
export function formatLongDate(ts: number) {
  return new Date(ts * 1000).toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

const PLACES = { steam: "na Steam", gog: "na GOG", emu: "no Orbit", retro: "no RetroAchievements" };

/**
 * Onde a conquista foi pega; `before` conta da outra origem, quando há duas. Com duas, o texto leva
 * também a data da origem mostrada, que a coluna de data (a mais antiga) já não diz.
 */
export function unlockOrigin(a: Pick<AchievementView, "origin" | "origins">) {
  if (!a.origin) return { text: "", before: null };
  const text = "Conquista pega " + PLACES[a.origin];
  const shownAt = a.origins?.find((o) => o.origin === a.origin)?.unlockedAt;
  const others = (a.origins ?? []).filter((o) => o.origin !== a.origin);
  // Com mais de uma outra, fala da mais antiga.
  const other = others.sort((x, y) => (x.unlockedAt || Infinity) - (y.unlockedAt || Infinity))[0];
  if (!other) return { text, before: null };
  const on = (at: number) =>
    ", em " +
    new Date(at * 1000).toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  const main = shownAt ? text + on(shownAt) : text;
  if (!other.unlockedAt) return { text: main, before: "Também " + PLACES[other.origin] };
  const word = shownAt && other.unlockedAt < shownAt ? "Antes," : "Também";
  return { text: main, before: `${word} ${PLACES[other.origin]}${on(other.unlockedAt)}` };
}
