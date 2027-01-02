import type { AchievementView } from "../../lib/services/api";
import { formatPct } from "../../lib/utils/format";

// Contas da Subida: conquistas por dia, a linha até a proporção atual e os marcos.

export const CLIMB_HEIGHT = 330;
const TOP = 58;
const BASE = CLIMB_HEIGHT - 34;
const EDGE = 20;
/** Largura mínima da subida, para os dias terem onde ficar. */
const MIN_REACH = 0.34;
/** Distância mínima entre dois marcos, em px. */
const MARK_GAP = 150;

export interface ClimbDay {
  key: string;
  at: number;
  list: AchievementView[];
  /** Ganhas até o fim do dia, contando as sem data. */
  count: number;
}
export interface Climb {
  days: ClimbDay[];
  undated: number;
  unlocked: number;
  total: number;
}
export interface Point {
  x: number;
  y: number;
}

/** O dia local de um instante, em segundos. */
export function dayKey(ts: number) {
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function climbDays(achievements: AchievementView[]): Climb {
  const unlocked = achievements.filter((a) => a.unlockedAt !== null);
  const dated = unlocked.filter((a) => a.unlockedAt!).sort((a, b) => a.unlockedAt! - b.unlockedAt!);
  const undated = unlocked.length - dated.length;
  const days: ClimbDay[] = [];
  dated.forEach((a, i) => {
    const key = dayKey(a.unlockedAt!);
    let day = days[days.length - 1];
    if (day?.key !== key) days.push((day = { key, at: a.unlockedAt!, list: [], count: 0 }));
    day.list.push(a);
    day.count = undated + i + 1;
  });
  return { days, undated, unlocked: unlocked.length, total: achievements.length };
}

const n = (v: number) => Math.round(v * 10) / 10;

export function climbGeometry({ days, undated, unlocked, total }: Climb, width: number) {
  const height = (count: number) => BASE - (count / Math.max(1, total)) * (BASE - TOP);
  const reach = (width - EDGE * 2) * Math.max(MIN_REACH, unlocked / Math.max(1, total));
  const start = { x: EDGE, y: height(undated) };
  const end = unlocked ? { x: EDGE + reach, y: height(unlocked) } : { x: EDGE, y: BASE };
  const points = days.map((d, i) => ({
    x: EDGE + ((i + 1) / days.length) * (end.x - EDGE),
    y: height(d.count),
  }));
  let line = "";
  if (points.length) {
    line = `M${start.x} ${n(start.y)}`;
    points.forEach((p, i) => {
      const q = i ? points[i - 1] : start;
      const bend = (p.x - q.x) * 0.5;
      line += `C${n(q.x + bend)} ${n(q.y)} ${n(p.x - bend)} ${n(p.y)} ${n(p.x)} ${n(p.y)}`;
    });
  }
  const last = width - EDGE;
  const span = last - end.x;
  const rest =
    unlocked < total
      ? `M${n(end.x)} ${n(end.y)}C${n(end.x + span * 0.5)} ${n(end.y)} ${n(last - span * 0.4)} ${TOP} ${last} ${TOP}`
      : "";
  return { start, end, points, line, rest, base: BASE, top: TOP };
}

export interface Mark {
  index: number;
  a: AchievementView;
  label: string;
  x: number;
  y: number;
}

/** Os dias que ganham ícone, por ordem de importância, sem um cobrir o outro. */
export function climbMarks({ days, unlocked, total }: Climb, points: Point[], width: number) {
  if (!days.length) return [];
  const last = days.length - 1;
  let rare: { index: number; a: AchievementView } | null = null;
  let big = 0;
  days.forEach((day, index) => {
    if (day.list.length > days[big].list.length) big = index;
    for (const a of day.list)
      if (a.globalPct && (!rare || a.globalPct < rare.a.globalPct!)) rare = { index, a };
  });
  const found = rare as { index: number; a: AchievementView } | null;
  const wanted: [number, AchievementView, string][] = [
    [last, days[last].list[days[last].list.length - 1], unlocked < total ? "a mais recente" : "fechou a órbita"],
  ];
  if (found) wanted.push([found.index, found.a, `a mais rara, ${formatPct(found.a.globalPct!)}`]);
  if (days[big].list.length > 1)
    wanted.push([big, days[big].list[0], `${days[big].list.length} num dia só`]);
  wanted.push([0, days[0].list[0], "a primeira"]);

  const marks: Mark[] = [];
  for (const [index, a, label] of wanted) {
    const x = Math.min(width - 74, Math.max(64, points[index].x));
    if (marks.every((m) => Math.abs(m.x - x) > MARK_GAP))
      marks.push({ index, a, label, x, y: points[index].y });
  }
  return marks;
}

/** O dia mais perto de `x`, ou nada quando o ponteiro já passou do fim da linha. */
export function nearestDay(points: Point[], x: number) {
  if (!points.length || x > points[points.length - 1].x + 40) return null;
  let best = 0;
  points.forEach((p, i) => {
    if (Math.abs(p.x - x) < Math.abs(points[best].x - x)) best = i;
  });
  return best;
}
