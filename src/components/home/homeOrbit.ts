// Contas da Home: planetas do "Seu sistema" e o anel das órbitas fechadas.
import type { GameCard } from "../../lib/services/api";
import { formatHours } from "../../lib/utils/format";

const MONTHS = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

const startOfDay = (ts: number) => new Date(ts * 1000).setHours(0, 0, 0, 0);

/** Dias corridos no calendário local (0 = hoje). */
export const daysAgo = (ts: number, now: number) =>
  Math.round((startOfDay(now) - startOfDay(ts)) / 864e5);

export function playedWhen(ts: number, now: number) {
  const days = daysAgo(ts, now);
  if (days <= 0) return "hoje";
  if (days === 1) return "ontem";
  if (days < 7) return `há ${days} dias`;
  const date = new Date(ts * 1000);
  const year = date.getFullYear();
  const text = `${date.getDate()} de ${MONTHS[date.getMonth()]}`;
  return year === new Date(now * 1000).getFullYear() ? text : `${text} de ${year}`;
}

export function progressLine(unlocked: number, total: number) {
  if (!total) return "Sem conquistas";
  const left = total - unlocked;
  if (left <= 0) return "Órbita fechada";
  return `${unlocked} de ${total}, ${left === 1 ? "falta 1" : "faltam " + left}`;
}

export function closedCaption(closedAt: number | null, total: number, minutes: number, now: number) {
  const count =
    `${total} ${total === 1 ? "conquista" : "conquistas"}` +
    (minutes > 0 ? ` em ${formatHours(minutes)}` : "");
  if (closedAt === null) return count;
  const when = playedWhen(closedAt, now);
  return `Fechado ${daysAgo(closedAt, now) < 7 ? when : "em " + when}, com ${count}`;
}

/* ---------- Seu sistema ---------- */

export const BANDS = [
  { label: "Hoje", until: 0, max: 3 },
  { label: "Esta semana", until: 7, max: 4 },
  { label: "Este mês", until: 31, max: 5 },
  { label: "Mais longe", until: Infinity, max: 5 },
] as const;

export interface Planet {
  game: GameCard;
  band: number;
}

export function pickPlanets(list: GameCard[], now: number): Planet[] {
  const age = (g: GameCard) => (g.lastPlayed === null ? Infinity : daysAgo(g.lastPlayed, now));
  const relevant = list.filter((g) => g.minutes >= 60 || (g.minutes >= 5 && age(g) <= 7));
  const pool = relevant.length < 3 ? list : relevant;
  return BANDS.flatMap((band, k) =>
    pool
      .filter((g) => {
        const days = age(g);
        // O último limite é infinito: quem não tem data cai nele.
        return BANDS.findIndex((b) => days <= b.until) === k;
      })
      .slice(0, band.max)
      .map((game) => ({ game, band: k })),
  );
}

const SYSTEM_HEIGHT = 760;
/** Espaço vertical de cada planeta além do diâmetro (o nome embaixo). */
const NAME_ROOM = 46;
const COLUMN_HEIGHT = SYSTEM_HEIGHT - 100;

export interface PlacedPlanet extends Planet {
  /** Diâmetro. */
  s: number;
  /** Raio da órbita e ângulo nela. */
  r: number;
  a: number;
  phase: number;
}

const clampSin = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

export function layoutSystem(planets: Planet[], width: number) {
  const cy = 352;
  const R = Math.min(150, width * 0.125);
  const inner = Math.min(width, 1300) - 72;
  const x0 = (width - inner) / 2;
  const cx = x0 + R * 2.1;
  const first = R * 2.42;
  const span = x0 + inner - 62 - cx - first;
  const radii = BANDS.map((_, k) => first + (span * k) / 3);

  const most = Math.max(1, ...planets.map((p) => p.game.minutes));
  const narrow = Math.max(0.78, Math.min(1, width / 1200));
  const placed: PlacedPlanet[] = BANDS.flatMap((_, k) => {
    const row = planets.filter((p) => p.band === k);
    const raw = row.map((p) => (50 + 62 * Math.sqrt(p.game.minutes / most)) * narrow);
    const sum = raw.reduce((a, s) => a + s, 0);
    // Cada coluna encolhe sozinha quando não cabe na altura.
    const fit = Math.min(1, (COLUMN_HEIGHT - row.length * NAME_ROOM) / (sum || 1));
    const total = sum * fit + row.length * NAME_ROOM;
    const gap = Math.max(0, Math.min(80, (COLUMN_HEIGHT - total) / (row.length + 1)));
    let y = -(total + gap * (row.length - 1)) / 2 + (row.length > 3 ? 26 : 8);
    return row.map((p, i) => {
      const s = raw[i] * fit;
      // A primeira faixa desce um pouco, para longe do título.
      const yc = y + s / 2 + (k === 0 ? 12 : 0);
      y += s + NAME_ROOM + gap;
      const a = Math.asin(clampSin(yc / radii[k], 0.95));
      return { ...p, s, r: radii[k], a, phase: i * 1.7 + k };
    });
  });

  const bands = BANDS.flatMap((band, k) => {
    if (!planets.some((p) => p.band === k)) return [];
    const y = Math.min(SYSTEM_HEIGHT - cy - 34, radii[k] * (k ? 0.9 : 0.72));
    const a = Math.asin(Math.min(0.98, y / radii[k]));
    return [{ label: band.label, index: k, left: cx + radii[k] * Math.cos(a), top: cy + y }];
  });

  return { height: SYSTEM_HEIGHT, x0, cx, cy, R, radii, bands, planets: placed };
}

export type SystemLayout = ReturnType<typeof layoutSystem>;

/* ---------- Anel das órbitas fechadas ---------- */

/** A partir daqui o círculo se fecha; abaixo disso é um leque. */
export const ringLoops = (n: number) => n >= 7;
export const ringStep = (n: number) => (ringLoops(n) ? 360 / n : 28);
export const startIndex = (n: number) => (ringLoops(n) ? 0 : Math.floor((n - 1) / 2));

export function clampAngle(angle: number, step: number, n: number) {
  return ringLoops(n) ? angle : Math.min(0, Math.max(-(n - 1) * step, angle));
}

export function wrapIndex(index: number, n: number) {
  return ringLoops(n) ? ((index % n) + n) % n : Math.max(0, Math.min(n - 1, index));
}

export const frontIndex = (angle: number, step: number, n: number) =>
  wrapIndex(Math.round(-angle / step), n);

/** Ângulo que traz a capa `index` para a frente; no círculo, pela volta mais curta. */
export function angleFor(index: number, angle: number, step: number, n: number) {
  const base = -index * step;
  return ringLoops(n) ? base + Math.round((angle - base) / 360) * 360 : base;
}

/* ---------- Grupos das órbitas fechadas ---------- */

export const PAGE = 20;

export const pageCount = (total: number) => Math.ceil(total / PAGE);

export const pageItems = <T>(list: T[], page: number) =>
  list.slice(page * PAGE, (page + 1) * PAGE);

/** Primeira e última posição do grupo, contando de 1. */
export const pageRange = (page: number, total: number) => ({
  from: page * PAGE + 1,
  to: Math.min(total, (page + 1) * PAGE),
});

export function pageText(page: number, total: number) {
  const { from, to } = pageRange(page, total);
  return `${from === to ? from : `${from} a ${to}`} de ${total}`;
}

/** O que o centro do buraco negro oferece. */
export const moreGroups = (page: number, total: number) =>
  page >= pageCount(total) - 1
    ? "Voltar ao começo"
    : `Ver mais ${Math.min(PAGE, total - (page + 1) * PAGE)}`;
