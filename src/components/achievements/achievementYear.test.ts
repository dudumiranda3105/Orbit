import { afterEach, describe, expect, it, vi } from "vitest";
import type { AchievementView } from "../../lib/services/api";
import {
  bigCards,
  daysInYear,
  entryId,
  groupDays,
  isRare,
  rarestPerGame,
  starPositions,
  yearCounts,
  datedUnlocks,
  iconLimit,
  inPeriod,
  periodCounts,
  periodIndex,
  periodLength,
  periodStart,
  RECENT,
  stackMoons,
} from "./achievementYear";

const ts = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime() / 1000;

let nextId = 1;
const unlock = (
  gameId: number,
  unlockedAt: number | null,
  globalPct: number | null = 50,
): AchievementView => ({
  id: nextId++,
  gameId,
  gameName: "Jogo " + gameId,
  apiName: "a" + nextId,
  name: "Conquista " + nextId,
  description: "",
  icon: null,
  iconGray: null,
  globalPct,
  unlockedAt,
  origin: "steam",
});

describe("achievementYear", () => {
  it("ignora conquistas sem data", () => {
    const list = [unlock(1, null), unlock(1, 0), unlock(1, -5), unlock(1, ts(2025, 3, 1))];
    expect(datedUnlocks(list)).toHaveLength(1);
  });

  it("agrupa por dia local e jogo, do mais novo ao mais antigo, com o jogo fechado primeiro", () => {
    const list = datedUnlocks([
      unlock(1, ts(2025, 3, 1, 0)),
      unlock(1, ts(2025, 3, 1, 23)),
      unlock(1, ts(2025, 3, 1, 9), 3),
      unlock(2, ts(2025, 3, 1, 10)),
      unlock(1, ts(2025, 3, 2, 1)),
    ]);
    const days = groupDays(list, new Map([[2, ts(2025, 3, 1, 10)]]));
    expect(days.map((d) => d.key)).toEqual(["2025-03-02", "2025-03-01"]);
    const day = days[1];
    expect(day.count).toBe(4);
    expect(day.entries.map((e) => [e.gameId, e.closed, e.list.length])).toEqual([
      [2, true, 1],
      [1, false, 3],
    ]);
    expect(day.entries[1].rarest?.globalPct).toBe(3);
    expect(day.entries[0].rarest).toBeNull();
  });

  it("conta os anos em ordem", () => {
    const list = datedUnlocks([
      unlock(1, ts(2025, 1, 1)),
      unlock(1, ts(2021, 6, 1)),
      unlock(1, ts(2025, 12, 31)),
    ]);
    expect(yearCounts(list)).toEqual([
      { year: 2021, count: 1 },
      { year: 2025, count: 2 },
    ]);
  });

  it("indexa o dia sem passar do vetor, mesmo em ano bissexto", () => {
    expect(periodIndex(new Date(2024, 0, 1, 0), 2024)).toBe(0);
    expect(periodIndex(new Date(2024, 11, 31, 23), 2024)).toBe(365);
    expect(periodIndex(new Date(2025, 11, 31, 23), 2025)).toBe(364);
    expect(daysInYear(2024)).toBe(366);
    expect(daysInYear(2025)).toBe(365);
  });

  it("considera rara acima de zero e até 20%", () => {
    expect([null, 0, 0.1, 20, 20.1].map(isRare)).toEqual([false, false, true, true, false]);
  });

  it("escolhe a mais rara de cada jogo", () => {
    const list = [
      unlock(1, 10, 9),
      unlock(1, 10, 2),
      unlock(2, 10, 40),
      unlock(3, null, 1),
      unlock(4, 10, null),
    ];
    expect(rarestPerGame(list, 5).map((a) => [a.gameId, a.globalPct])).toEqual([
      [3, 1],
      [1, 2],
      [2, 40],
    ]);
    expect(rarestPerGame(list, 1)).toHaveLength(1);
  });

  it("dá um card grande por jogo no ano: fechado no dia ou com 10 ou mais", () => {
    const many = (gameId: number, day: number, n: number) =>
      Array.from({ length: n }, () => unlock(gameId, ts(2025, 3, day)));
    const list = datedUnlocks([...many(1, 1, 10), ...many(1, 5, 12), ...many(2, 1, 9), ...many(3, 2, 1)]);
    const days = groupDays(list, new Map([[3, ts(2025, 3, 2)]]));
    const big = bigCards(days);
    const id = (key: string, gameId: number) => entryId(days.find((d) => d.key === key)!, { gameId });
    expect([...big].sort()).toEqual([id("2025-03-02", 3), id("2025-03-05", 1)].sort());
  });

  it("limita os ícones ao que cabe junto do +N, com mínimo de 1", () => {
    // sem medida vale o teto
    expect(iconLimit(30, 14, null, 34)).toBe(14);
    // 1280: cabem os 14
    expect(iconLimit(300, 14, 662, 34)).toBe(14);
    // 900: os 9 de antes
    expect(iconLimit(300, 9, 408, 34)).toBe(9);
    // 1081 a 1195: menos que o teto
    expect(iconLimit(30, 14, 484, 34)).toBe(11);
    // todos cabem sem +N
    expect(iconLimit(10, 14, 10 * 34 + 9 * 5, 34)).toBe(10);
    expect(iconLimit(30, 14, 20, 34)).toBe(1);
    for (let space = 90; space <= 700; space++) {
      const n = iconLimit(300, 14, space, 34);
      // ícones, vãos, margem e "+NNN" (9px por caractere)
      expect(n * 34 + n * 5 + 5 + 4 * 9).toBeLessThanOrEqual(space);
    }
  });

  it("posiciona só as raras, sem sair do céu e sem sobrepor", () => {
    const list = datedUnlocks([
      ...Array.from({ length: 6 }, () => unlock(1, ts(2025, 6, 1), 2)),
      unlock(1, ts(2025, 6, 1), 80),
    ]);
    const stars = starPositions(list, () => 800, 100);
    expect(stars).toHaveLength(6);
    for (const s of stars) {
      expect(s.x).toBeGreaterThanOrEqual(80);
      expect(s.x).toBeLessThanOrEqual(1520);
      expect(s.y).toBeGreaterThanOrEqual(16);
      expect(s.y).toBeLessThanOrEqual(258);
    }
    for (const a of stars)
      for (const b of stars)
        if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r);
  });
});

describe("período de 4 meses", () => {
  afterEach(() => vi.unstubAllEnvs());
  const now = new Date(2026, 11, 22, 15);

  it("são 122 dias terminando hoje, inclusive", () => {
    expect(periodStart(RECENT, now)).toEqual(new Date(2026, 7, 23));
    expect(periodLength(RECENT)).toBe(122);
    expect(periodIndex(new Date(2026, 7, 23, 0), RECENT, now)).toBe(0);
    expect(periodIndex(new Date(2026, 11, 22, 23), RECENT, now)).toBe(121);
    expect(inPeriod(new Date(2026, 7, 22, 23), RECENT, now)).toBe(false);
    expect(inPeriod(new Date(2026, 7, 23, 0), RECENT, now)).toBe(true);
    expect(inPeriod(new Date(2026, 11, 22, 23), RECENT, now)).toBe(true);
    expect(inPeriod(new Date(2026, 11, 23, 0), RECENT, now)).toBe(false);
  });

  it("atravessa a virada de ano", () => {
    const january = new Date(2027, 0, 10, 9);
    expect(periodStart(RECENT, january)).toEqual(new Date(2026, 8, 11));
    expect(periodIndex(january, RECENT, january)).toBe(121);
    expect(inPeriod(new Date(2026, 11, 31, 23), RECENT, january)).toBe(true);
  });

  it("não encurta nem estica um dia no horário de verão", () => {
    vi.stubEnv("TZ", "America/New_York");
    const after = new Date(2026, 3, 1, 12);
    expect(periodIndex(after, RECENT, after)).toBe(121);
    expect(periodIndex(new Date(2026, 2, 8, 23, 30), RECENT, after)).toBe(97);
    expect(periodIndex(new Date(2026, 2, 9, 0, 30), RECENT, after)).toBe(98);
  });

  it("no ano, segue o calendário", () => {
    expect(periodStart(2025, now)).toEqual(new Date(2025, 0, 1));
    expect(periodLength(2024)).toBe(366);
    expect(periodIndex(new Date(2025, 11, 31, 23), 2025, now)).toBe(364);
    expect(inPeriod(new Date(2025, 0, 1), 2025, now)).toBe(true);
    expect(inPeriod(new Date(2026, 0, 1), 2025, now)).toBe(false);
  });

  it("vem depois dos anos, só com conquista e se não repetir o único ano", () => {
    const count = (...dates: number[]) => periodCounts(datedUnlocks(dates.map((d) => unlock(1, d))), now);
    expect(count(ts(2026, 12, 1), ts(2025, 1, 1))).toEqual([
      { year: 2025, count: 1 },
      { year: 2026, count: 1 },
      { year: RECENT, count: 1 },
    ]);
    expect(count(ts(2026, 12, 1), ts(2026, 1, 1))).toHaveLength(2);
    expect(count(ts(2026, 12, 1))).toEqual([{ year: 2026, count: 1 }]);
    expect(count(ts(2025, 1, 1))).toEqual([{ year: 2025, count: 1 }]);
    expect(count()).toEqual([]);
  });
});

describe("tempo jogado nos dias", () => {
  const played = (day: string, gameId: number, minutes: number) => ({
    day,
    gameId,
    minutes,
    gameName: "Jogo " + gameId,
  });

  it("soma o tempo, cria dias e jogos sem conquista e ordena", () => {
    const list = datedUnlocks([unlock(1, ts(2025, 3, 1))]);
    const days = groupDays(list, new Map(), [
      played("2025-03-01", 2, 30),
      played("2025-03-01", 1, 51),
      played("2025-03-01", 3, 90),
      played("2025-03-02", 2, 60),
    ]);
    expect(days.map((d) => [d.key, d.count])).toEqual([
      ["2025-03-02", 0],
      ["2025-03-01", 1],
    ]);
    expect(days[1].entries.map((e) => [e.gameId, e.list.length, e.minutes])).toEqual([
      [1, 1, 51],
      [3, 0, 90],
      [2, 0, 30],
    ]);
    expect(days[0].entries[0]).toMatchObject({ gameName: "Jogo 2", closed: false, rarest: null });
    expect(bigCards(days).size).toBe(0);
  });
});

describe("luas", () => {
  it("sobem quando se encostam, inclusive com dias vizinhos", () => {
    expect(stackMoons([{ x: 0, y: 100 }, { x: 60, y: 100 }])).toEqual([100, 100]);
    const points = [{ x: 10, y: 100 }, { x: 0, y: 100 }, { x: 5, y: 100 }];
    const ys = stackMoons(points);
    expect(ys[1]).toBe(100);
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++)
        expect(Math.hypot(points[i].x - points[j].x, ys[i] - ys[j])).toBeGreaterThanOrEqual(25);
  });
});

it("em janeiro, mantém os 4 meses se houver tempo jogado fora do único ano", () => {
  const now = new Date(2027, 0, 10, 12);
  const list = datedUnlocks([unlock(1, ts(2026, 12, 1))]);
  const years = [{ year: 2026, count: 1 }];
  expect(periodCounts(list, now)).toEqual(years);
  expect(periodCounts(list, now, [{ day: "2026-12-02" }])).toEqual(years);
  // fora dos 4 meses não conta
  expect(periodCounts(list, now, [{ day: "2027-01-11" }])).toEqual(years);
  expect(periodCounts(list, now, [{ day: "2027-01-05" }])).toEqual([
    ...years,
    { year: RECENT, count: 1 },
  ]);
});
