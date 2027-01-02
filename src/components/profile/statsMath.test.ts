import { describe, expect, it } from "vitest";
import type { AchievementView, ActivityDay, GameCard } from "../../lib/services/api";
import {
  hourCounts,
  nightShare,
  phaseCounts,
  plural,
  yearHabits,
  yearStats,
} from "./statsMath";

const pad = (n: number) => String(n).padStart(2, "0");

/** O ano inteiro, como o `get_stats` manda. */
function year(y: number, set: Record<string, [number, number]> = {}): ActivityDay[] {
  const out: ActivityDay[] = [];
  for (const d = new Date(y, 0, 1, 12); d.getFullYear() === y; d.setDate(d.getDate() + 1)) {
    const date = `${y}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const [unlocks, minutes] = set[date] ?? [0, 0];
    out.push({ date, unlocks, minutes, level: unlocks || minutes ? 1 : 0 });
  }
  return out;
}
const unlock = (when: Date, gameId = 1) =>
  ({ gameId, unlockedAt: when.getTime() / 1000 }) as AchievementView;

describe("yearStats", () => {
  it("acha o total, o dia mais forte, a sequência e os dias ativos", () => {
    const days = year(2026, {
      "2026-03-01": [2, 0],
      "2026-03-02": [0, 30],
      "2026-03-03": [7, 10],
      "2026-05-10": [1, 0],
    });
    const s = yearStats(days, new Date(2026, 5, 1, 12));
    expect(s.total).toBe(10);
    expect(s.max).toBe(7);
    expect(s.best?.date).toBe("2026-03-03");
    expect(s.streak).toEqual({ length: 3, end: "2026-03-03" });
    expect(s.active).toBe(4);
    expect(days[s.today].date).toBe("2026-06-01");
  });

  it("funciona em ano bissexto e no dia 1º de janeiro", () => {
    const s = yearStats(year(2028, { "2028-12-31": [1, 0] }), new Date(2028, 0, 1, 0, 5));
    expect(s.days).toBe(366);
    expect(s.today).toBe(0);
    expect(s.best?.date).toBe("2028-12-31");
  });

  it("não inventa dia forte nem sequência num ano vazio", () => {
    const s = yearStats(year(2026), new Date(2026, 5, 1));
    expect(s).toMatchObject({ total: 0, max: 0, best: null, streak: null, active: 0 });
    expect(yearStats([], new Date(2026, 5, 1))).toMatchObject({ days: 0, today: -1 });
  });
});

it("yearHabits olha só o ano atual", () => {
  const list = [
    unlock(new Date(2025, 0, 6, 9), 9),
    unlock(new Date(2025, 0, 6, 9), 8),
    unlock(new Date(2025, 0, 6, 9), 7),
    unlock(new Date(2026, 2, 1, 22), 1),
    unlock(new Date(2026, 2, 8, 22), 2),
    unlock(new Date(2026, 2, 9, 10), 2),
  ];
  // 1º e 8 de março de 2026 são domingos
  expect(yearHabits(list, new Date(2026, 5, 1))).toEqual({ games: 2, hour: 22, weekday: 0 });
  expect(yearHabits([], new Date(2026, 5, 1))).toEqual({ games: 0, hour: null, weekday: null });
});

it("conta as horas e a fatia entre 18h e 5h", () => {
  const counts = hourCounts([
    unlock(new Date(2020, 0, 1, 18)),
    unlock(new Date(2021, 0, 1, 4, 59)),
    unlock(new Date(2022, 0, 1, 5)),
    unlock(new Date(2023, 0, 1, 17, 59)),
    { unlockedAt: null } as AchievementView,
  ]);
  expect(counts).toHaveLength(24);
  expect(counts[18]).toBe(1);
  expect(nightShare(counts)).toBe(50);
  expect(nightShare(hourCounts([]))).toBeNull();
});

it("separa os jogos em fases e ignora os sem conquista", () => {
  const g = (unlocked: number, total: number) => ({ unlocked, total }) as GameCard;
  expect(phaseCounts([g(0, 10), g(4, 10), g(5, 10), g(9, 10), g(10, 10), g(0, 0)])).toEqual([1, 1, 2, 1]);
  expect(phaseCounts([])).toEqual([0, 0, 0, 0]);
});

it("concorda o plural", () => {
  expect(plural(1, "dia", "dias")).toBe("1 dia");
  expect(plural(0, "dia", "dias")).toBe("0 dias");
  expect(plural(1327, "jogo", "jogos")).toBe("1.327 jogos");
});
