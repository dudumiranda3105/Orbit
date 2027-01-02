/** Contas puras da aba Conquistas. Datas sempre no fuso local. */
import type { AchievementView } from "../../lib/services/api";

export type Unlock = AchievementView & { unlockedAt: number };
export interface DayEntry {
  gameId: number;
  gameName: string;
  list: Unlock[];
  closed: boolean;
  rarest: Unlock | null;
  /** Tempo jogado no dia; 0 quando não se sabe. */
  minutes: number;
}
/** Tempo jogado num dia, com o nome do jogo (ele pode não ter conquista nenhuma no dia). */
export interface Played {
  day: string;
  gameId: number;
  gameName: string;
  minutes: number;
}
export interface Day {
  key: string;
  /** Meio-dia local do dia. */
  date: Date;
  count: number;
  entries: DayEntry[];
}
export interface Star {
  a: Unlock;
  x: number;
  y: number;
  r: number;
}

export const SKY_WIDTH = 1600;

export const isRare = (pct: number | null) => pct !== null && pct > 0 && pct <= 20;

export const datedUnlocks = (list: AchievementView[]) =>
  list.filter((a): a is Unlock => a.unlockedAt !== null && a.unlockedAt > 0);

const pad = (n: number) => String(n).padStart(2, "0");
const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dayKey = (ts: number) => dateKey(new Date(ts * 1000));

// Em UTC para o horário de verão não encurtar nem esticar um dia.
const dayNumber = (year: number, month: number, day: number) =>
  Date.UTC(year, month, day) / 864e5;

export const daysInYear = (year: number) => dayNumber(year + 1, 0, 1) - dayNumber(year, 0, 1);

/** Período dos últimos 4 meses; os outros períodos são o próprio ano. */
export const RECENT = 0;
const RECENT_DAYS = 122;

/** Primeiro dia do período. O de 4 meses termina hoje, inclusive. */
export const periodStart = (period: number, now = new Date()) =>
  period === RECENT
    ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - RECENT_DAYS + 1)
    : new Date(period, 0, 1);

export const periodLength = (period: number) =>
  period === RECENT ? RECENT_DAYS : daysInYear(period);

/** Posição do dia dentro do período, contando do zero. */
export const periodIndex = (d: Date, period: number, now = new Date()) => {
  const start = periodStart(period, now);
  return (
    dayNumber(d.getFullYear(), d.getMonth(), d.getDate()) -
    dayNumber(start.getFullYear(), start.getMonth(), start.getDate())
  );
};

export const inPeriod = (d: Date, period: number, now = new Date()) => {
  const index = periodIndex(d, period, now);
  return index >= 0 && index < periodLength(period);
};

/** Dias inteiros entre `date` e hoje. */
export const daysAgo = (date: Date, now = new Date()) =>
  dayNumber(now.getFullYear(), now.getMonth(), now.getDate()) -
  dayNumber(date.getFullYear(), date.getMonth(), date.getDate());

export const entryId = (day: { key: string }, entry: { gameId: number }) =>
  `${day.key}:${entry.gameId}`;

/**
 * Do dia mais novo ao mais antigo; em cada dia, o jogo fechado, depois o com mais conquistas
 * e o mais jogado.
 */
export function groupDays(
  list: Unlock[],
  closedAt: Map<number, number>,
  play: Played[] = [],
): Day[] {
  const days = new Map<string, Map<number, DayEntry>>();
  const entryOf = (key: string, gameId: number, gameName: string) => {
    let games = days.get(key);
    if (!games) days.set(key, (games = new Map()));
    let entry = games.get(gameId);
    if (!entry)
      games.set(
        gameId,
        (entry = { gameId, gameName, list: [], closed: false, rarest: null, minutes: 0 }),
      );
    return entry;
  };
  for (const a of list) entryOf(dayKey(a.unlockedAt), a.gameId, a.gameName).list.push(a);
  for (const p of play) entryOf(p.day, p.gameId, p.gameName).minutes += p.minutes;
  return [...days]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, games]) => {
      const entries = [...games.values()];
      for (const entry of entries) {
        const closed = closedAt.get(entry.gameId);
        entry.closed = entry.list.length > 0 && closed !== undefined && dayKey(closed) === key;
        entry.rarest =
          entry.list
            .filter((a) => isRare(a.globalPct))
            .sort((a, b) => a.globalPct! - b.globalPct!)[0] ?? null;
      }
      entries.sort(
        (a, b) =>
          Number(b.closed) - Number(a.closed) ||
          b.list.length - a.list.length ||
          b.minutes - a.minutes,
      );
      return {
        key,
        date: new Date(key + "T12:00"),
        count: entries.reduce((sum, e) => sum + e.list.length, 0),
        entries,
      };
    });
}

export function yearCounts(list: Unlock[]) {
  const counts = new Map<number, number>();
  for (const a of list) {
    const year = new Date(a.unlockedAt * 1000).getFullYear();
    counts.set(year, (counts.get(year) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => a - b).map(([year, count]) => ({ year, count }));
}

/**
 * Os anos com conquista e, por último, os 4 meses. Eles saem se repetirem o único ano: as
 * mesmas conquistas e nenhum tempo jogado no período fora dele.
 */
export function periodCounts(list: Unlock[], now = new Date(), play: { day: string }[] = []) {
  const years = yearCounts(list);
  const count = list.filter((a) => inPeriod(new Date(a.unlockedAt * 1000), RECENT, now)).length;
  const repeats =
    years.length === 1 &&
    years[0].count === count &&
    !play.some((p) => {
      const date = new Date(p.day + "T12:00");
      return date.getFullYear() !== years[0].year && inPeriod(date, RECENT, now);
    });
  return count === 0 || repeats ? years : [...years, { year: RECENT, count }];
}

/** Altura (px) de cada lua: sobe quando encostaria em outra, mesmo de um dia vizinho. */
export function stackMoons(moons: { x: number; y: number }[]) {
  const placed: { x: number; y: number }[] = [];
  const out = moons.map((m) => m.y);
  for (const i of moons.map((_, i) => i).sort((a, b) => moons[a].x - moons[b].x)) {
    const { x } = moons[i];
    let { y } = moons[i];
    for (let n = 0; n < moons.length; n++) {
      const hit = placed.find((m) => Math.hypot(m.x - x, m.y - y) < 25);
      if (!hit) break;
      y = hit.y - Math.sqrt(Math.max(0, 26 ** 2 - (hit.x - x) ** 2));
    }
    placed.push({ x, y });
    out[i] = y;
  }
  return out;
}

/** As mais raras de todo o período, uma por jogo. */
export function rarestPerGame(list: AchievementView[], limit = 5) {
  const seen = new Set<number>();
  return list
    .filter((a) => a.globalPct !== null && a.globalPct > 0)
    .sort((a, b) => a.globalPct! - b.globalPct!)
    .filter((a) => !seen.has(a.gameId) && seen.add(a.gameId))
    .slice(0, limit);
}

/** Entradas que ganham o card com arte: uma por jogo, no período. */
export function bigCards(days: Day[]) {
  const games = new Set<number>();
  const ids = new Set<string>();
  for (const day of days)
    for (const entry of day.entries)
      if ((entry.closed || entry.list.length >= 10) && !games.has(entry.gameId)) {
        games.add(entry.gameId);
        ids.add(entryId(day, entry));
      }
  return ids;
}

/**
 * Quantos ícones de `size` px mostrar, sem passar de `max` nem do espaço, contando o "+N".
 * `space` nulo (ainda sem medida) deixa o teto.
 */
export function iconLimit(count: number, max: number, space: number | null, size: number) {
  if (space === null) return max;
  const gap = 5;
  const shown = Math.min(count, max);
  if (shown === count && count * (size + gap) - gap <= space) return count;
  // margem do "+N" e folga de 9px por caractere
  const rest = 5 + (String(count).length + 1) * 9;
  return Math.max(1, Math.min(shown, Math.floor((space - rest) / (size + gap))));
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
/** Número estável de 0 a 1 a partir de uma semente. */
const noise = (seed: number) => Math.abs(Math.sin(seed)) % 1;

/**
 * Estrelas das raras: mais alta quanto mais rara. A relaxação afasta as que ficariam
 * sobrepostas, mais na horizontal que na vertical.
 */
export function starPositions(list: Unlock[], xOf: (date: Date) => number, side: number): Star[] {
  const stars = list
    .filter((a) => isRare(a.globalPct))
    .map((a) => {
      const pct = a.globalPct!;
      const t = Math.log(Math.max(pct, 0.5) / 0.5) / Math.log(40);
      const h = noise(Math.sin(a.id * 12.9898) * 43758.5453);
      const h2 = noise(Math.sin(a.id * 78.233) * 12543.123);
      return {
        a,
        x: xOf(new Date(a.unlockedAt * 1000)) + (h - 0.5) * 60,
        y: 30 + t * 210 + (h2 - 0.5) * 34,
        r: pct < 5 ? 11 : pct < 10 ? 6.5 : 2.6,
      };
    });
  for (let n = 0; n < 60; n++)
    for (let i = 0; i < stars.length; i++)
      for (let j = i + 1; j < stars.length; j++) {
        const p = stars[i];
        const q = stars[j];
        const dx = q.x - p.x || 0.1;
        const dy = q.y - p.y || 0.1;
        const d = Math.hypot(dx, dy);
        const min = (p.r + q.r) * 1.05 + 9;
        if (d < min) {
          const f = (min - d) / d / 2;
          p.x -= dx * f;
          q.x += dx * f;
          p.y -= dy * f * 0.4;
          q.y += dy * f * 0.4;
        }
      }
  return stars.map((s) => ({
    ...s,
    x: clamp(s.x, side - 20, SKY_WIDTH - side + 20),
    y: clamp(s.y, 16, 258),
  }));
}
