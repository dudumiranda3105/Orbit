/** Contas puras da aba Estatísticas do perfil. Datas sempre no fuso local. */
import type { AchievementView, ActivityDay, GameCard } from "../../lib/services/api";
import { formatCount } from "../../lib/utils/format";
import { datedUnlocks, dayKey } from "../achievements/achievementYear";

export const plural = (n: number, one: string, many: string) =>
  `${formatCount(n)} ${n === 1 ? one : many}`;

export const isActive = (d: ActivityDay) => d.unlocks > 0 || d.minutes > 0;

export function yearStats(days: ActivityDay[], now = new Date()) {
  const todayKey = dayKey(now.getTime() / 1000);
  let total = 0;
  let max = 0;
  let active = 0;
  let run = 0;
  let best: ActivityDay | null = null;
  let streak: { length: number; end: string } | null = null;
  for (const day of days) {
    total += day.unlocks;
    if (day.unlocks > max) {
      max = day.unlocks;
      best = day;
    }
    if (!isActive(day)) {
      run = 0;
      continue;
    }
    active++;
    run++;
    if (!streak || run > streak.length) streak = { length: run, end: day.date };
  }
  return {
    days: days.length,
    today: days.findIndex((d) => d.date === todayKey),
    total,
    max,
    best,
    streak,
    active,
  };
}

const mostCommon = (counts: number[]) => {
  const max = Math.max(...counts);
  return max > 0 ? counts.indexOf(max) : null;
};

export function hourCounts(list: AchievementView[]) {
  const counts: number[] = Array(24).fill(0);
  for (const a of datedUnlocks(list)) counts[new Date(a.unlockedAt * 1000).getHours()]++;
  return counts;
}

/** Jogos, horário e dia da semana (0 é domingo) das conquistas do ano de `now`. */
export function yearHabits(list: AchievementView[], now = new Date()) {
  const mine = datedUnlocks(list).filter(
    (a) => new Date(a.unlockedAt * 1000).getFullYear() === now.getFullYear(),
  );
  const week: number[] = Array(7).fill(0);
  for (const a of mine) week[new Date(a.unlockedAt * 1000).getDay()]++;
  return {
    games: new Set(mine.map((a) => a.gameId)).size,
    hour: mostCommon(hourCounts(mine)),
    weekday: mostCommon(week),
  };
}

/** Porcentagem das conquistas feitas das 18h às 5h; `null` sem conquista nenhuma. */
export function nightShare(counts: number[]) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const night = counts.reduce((sum, n, hour) => (hour >= 18 || hour < 5 ? sum + n : sum), 0);
  return Math.round((night / total) * 100);
}

/** Quantos jogos com conquista: nenhuma, menos da metade, metade ou mais e todas. */
export function phaseCounts(games: GameCard[]) {
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (const { unlocked, total } of games) {
    if (total <= 0) continue;
    out[unlocked >= total ? 3 : unlocked === 0 ? 0 : unlocked * 2 < total ? 1 : 2]++;
  }
  return out;
}
