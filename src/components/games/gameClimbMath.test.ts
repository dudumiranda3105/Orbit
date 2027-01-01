import { describe, expect, it } from "vitest";
import type { AchievementView } from "../../lib/services/api";
import { climbDays, climbGeometry, climbMarks, dayKey, nearestDay } from "./gameClimbMath";

const at = (day: number, hour = 12) => new Date(2026, 0, day, hour).getTime() / 1000;
const ach = (id: number, unlockedAt: number | null, globalPct: number | null = 50) =>
  ({ id, name: "a" + id, unlockedAt, globalPct }) as AchievementView;

describe("climbDays", () => {
  it("agrupa por dia local e acumula", () => {
    const c = climbDays([ach(1, at(2, 1)), ach(2, at(1)), ach(3, at(2, 23)), ach(4, null)]);
    expect(c.days.map((d) => [d.key, d.list.map((a) => a.id), d.count])).toEqual([
      [dayKey(at(1)), [2], 1],
      [dayKey(at(2)), [1, 3], 3],
    ]);
    expect(c.unlocked).toBe(3);
    expect(c.total).toBe(4);
  });

  it("conquista sem data não vira dia, mas conta no total", () => {
    const c = climbDays([ach(1, 0), ach(2, at(5)), ach(3, null)]);
    expect(c.days).toHaveLength(1);
    expect(c.days[0].count).toBe(2);
    expect(c.unlocked).toBe(2);
    expect(c.undated).toBe(1);
  });

  it("sem nada ganho não tem dias", () => {
    expect(climbDays([ach(1, null)]).days).toEqual([]);
  });
});

describe("climbGeometry", () => {
  it("termina na proporção atual", () => {
    const c = climbDays([ach(1, at(1)), ach(2, at(2)), ach(3, null), ach(4, null)]);
    const g = climbGeometry(c, 1000);
    expect(g.points).toHaveLength(2);
    expect(g.end.x).toBeCloseTo(20 + 960 * 0.5);
    expect(g.end.y).toBeCloseTo((g.base + g.top) / 2);
    expect(g.rest).not.toBe("");
  });

  it("um dia só ainda ocupa espaço", () => {
    const c = climbDays([ach(1, at(1)), ...Array.from({ length: 99 }, (_, i) => ach(i + 2, null))]);
    const g = climbGeometry(c, 1000);
    expect(g.points[0].x).toBeCloseTo(20 + 960 * 0.34);
    expect(g.line.startsWith("M20 ")).toBe(true);
  });

  it("100% chega ao fim, sem trecho tracejado", () => {
    const g = climbGeometry(climbDays([ach(1, at(1)), ach(2, at(2))]), 1000);
    expect(g.end).toEqual({ x: 980, y: g.top });
    expect(g.rest).toBe("");
  });

  it("zero dias e zero ganhas é só o trecho tracejado", () => {
    const g = climbGeometry(climbDays([ach(1, null)]), 1000);
    expect(g.points).toEqual([]);
    expect(g.line).toBe("");
    expect(g.rest.startsWith("M20 ")).toBe(true);
  });
});

describe("climbMarks", () => {
  const list = Array.from({ length: 200 }, (_, i) => ach(i + 1, at(1 + i), i === 100 ? 0.5 : 40));
  list.push(ach(500, at(50, 13)), ach(501, at(50, 14)));

  it("não se sobrepõem nem saem da tela", () => {
    for (const width of [828, 1228]) {
      const c = climbDays(list);
      const marks = climbMarks(c, climbGeometry(c, width).points, width);
      expect(marks.length).toBeGreaterThan(1);
      for (const m of marks) {
        expect(m.x).toBeGreaterThanOrEqual(64);
        expect(m.x).toBeLessThanOrEqual(width - 74);
        for (const other of marks)
          if (other !== m) expect(Math.abs(other.x - m.x)).toBeGreaterThan(150);
      }
    }
  });

  it("diz fechou a órbita quando não falta nada, e não repete o dia", () => {
    const c = climbDays([ach(1, at(1), 3)]);
    const marks = climbMarks(c, climbGeometry(c, 1228).points, 1228);
    expect(marks.map((m) => m.label)).toEqual(["fechou a órbita"]);
  });

  it("ignora porcentagem zerada como mais rara", () => {
    const c = climbDays([ach(1, at(1), 0), ach(2, at(2), null), ach(3, null)]);
    const marks = climbMarks(c, climbGeometry(c, 1228).points, 1228);
    expect(marks.some((m) => m.label.startsWith("a mais rara"))).toBe(false);
    expect(marks[0].label).toBe("a mais recente");
  });
});

it("nearestDay devolve o dia mais perto, ou nada depois da linha", () => {
  const points = [{ x: 100, y: 0 }, { x: 200, y: 0 }];
  expect(nearestDay(points, 0)).toBe(0);
  expect(nearestDay(points, 170)).toBe(1);
  expect(nearestDay(points, 260)).toBeNull();
  expect(nearestDay([], 10)).toBeNull();
});
