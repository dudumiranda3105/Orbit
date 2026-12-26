/** O caminho de estrela em estrela do centro até um jogo, desviando dos planetas e dos nomes. */
import type { PlacedPlanet, SystemLayout } from "./homeOrbit";

export type Point = [number, number];

/**
 * Tentativas, da malha larga e folgada à fina e apertada. `hop` é o maior salto entre estrelas.
 * A última é o recurso: sem folga e com saltos longos.
 */
const ATTEMPTS = [
  { grid: 62, air: 1, hop: 230 },
  { grid: 46, air: 0.6, hop: 230 },
  { grid: 34, air: 0.3, hop: 230 },
  { grid: 27, air: 0, hop: 340 },
];

/** Até esta largura da seção o subtítulo quebra em duas linhas (ver `HomeSystem.css`). */
const NARROW_TITLE = 1060;

/** Largura estimada do nome embaixo do planeta. */
export const nameWidth = (name: string) => Math.min(138, name.length * 6.8);

/** Caixa: esquerda, cima, direita, baixo. */
type Box = [number, number, number, number];
interface Obstacle {
  x: number;
  y: number;
  r: number;
  box: Box;
}

/** Número de 0 a 1 que só depende de `n`. */
export const noise = (n: number) => {
  const v = Math.sin(n * 12.9898 + 4.1) * 43758.5453;
  return v - Math.floor(v);
};

export const planetHome = (sys: SystemLayout, p: PlacedPlanet): Point => [
  sys.cx + p.r * Math.cos(p.a),
  sys.cy + p.r * Math.sin(p.a),
];

const inBox = (x: number, y: number, b: Box, margin = 0) =>
  x > b[0] - margin && x < b[2] + margin && y > b[1] - margin && y < b[3] + margin;

/** Distância do ponto (x, y) ao trecho de `a` a `b`. */
function distanceTo(a: Point, b: Point, x: number, y: number) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1);
  const k = Math.max(0, Math.min(1, t));
  return Math.hypot(a[0] + dx * k - x, a[1] + dy * k - y);
}

/** O trecho de `a` a `b` entra na caixa? Recorta o trecho pelos lados dela. */
function cuts(a: Point, b: Point, box: Box) {
  let from = 0;
  let to = 1;
  for (const axis of [0, 1]) {
    const start = a[axis];
    const delta = b[axis] - start;
    const min = box[axis];
    const max = box[axis + 2];
    if (!delta) {
      if (start <= min || start >= max) return false;
      continue;
    }
    const enter = ((delta > 0 ? min : max) - start) / delta;
    const leave = ((delta > 0 ? max : min) - start) / delta;
    from = Math.max(from, enter);
    to = Math.min(to, leave);
    if (from >= to) return false;
  }
  return true;
}

const isFree = (a: Point, b: Point, obstacles: Obstacle[]) =>
  obstacles.every((o) => distanceTo(a, b, o.x, o.y) >= o.r && !cuts(a, b, o.box));

/** Os outros planetas com os nomes, o título e o nome do próprio destino. */
function obstaclesFor(
  sys: SystemLayout,
  width: number,
  goal: PlacedPlanet,
  air: number,
): Obstacle[] {
  const obstacles = sys.planets
    .filter((p) => p !== goal)
    .map((p): Obstacle => {
      const [x, y] = planetHome(sys, p);
      const half = nameWidth(p.game.name) / 2 + 6 * air;
      const top = y + p.s / 2;
      return {
        x,
        y,
        r: p.s / 2 + 5 + 9 * air,
        box: [x - half, top + 6 - 4 * air, x + half, top + 27 + 5 * air],
      };
    });
  const [x, y] = planetHome(sys, goal);
  const half = nameWidth(goal.game.name) / 2;
  const wall = (box: Box): Obstacle => ({ x: -999, y: -999, r: 0, box });
  obstacles.push(
    wall([0, 0, sys.x0 + (width <= NARROW_TITLE ? 560 : 775), 100]),
    wall([x - half, y + goal.s / 2 + 6, x + half, y + goal.s / 2 + 27]),
  );
  return obstacles;
}

/** Centro, destino e uma malha tremida de estrelas candidatas, fora de tudo que há no caminho. */
function candidates(
  sys: SystemLayout,
  width: number,
  goal: PlacedPlanet,
  obstacles: Obstacle[],
  { grid, air }: (typeof ATTEMPTS)[number],
) {
  const { cx, cy, R, x0, height } = sys;
  const right = x0 + Math.min(width, 1300) - 72 + 30;
  const target = planetHome(sys, goal);
  const nodes: Point[] = [[cx, cy], target];
  for (let gy = 0; gy * grid < height - 80; gy++)
    for (let gx = 0; gx * grid < width - cx; gx++) {
      const k = gx * 31 + gy * 17;
      const x = cx + gx * grid + (noise(k) - 0.5) * grid * 0.55;
      const y = 40 + gy * grid + (noise(k + 0.5) - 0.5) * grid * 0.55;
      const blocked =
        x > right ||
        Math.hypot(x - cx, (y - cy) * 1.2) < R * 1.95 ||
        (y > cy + R * 1.35 && x < cx + 190) ||
        Math.hypot(x - target[0], y - target[1]) < goal.s / 2 + 22 + 12 * air ||
        obstacles.some(
          (o) => Math.hypot(o.x - x, o.y - y) < o.r + 8 * air || inBox(x, y, o.box, 9 * air),
        );
      if (!blocked) nodes.push([x, y]);
    }
  return nodes;
}

/** Menor custo do nó 0 (centro) ao nó 1 (destino); `null` sem caminho. */
function shortest(
  nodes: Point[],
  obstacles: Obstacle[],
  { grid, hop }: (typeof ATTEMPTS)[number],
  R: number,
) {
  const n = nodes.length;
  const cost: number[] = Array(n).fill(Infinity);
  const prev: number[] = Array(n).fill(-1);
  const done: boolean[] = Array(n).fill(false);
  cost[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || cost[i] < cost[u])) u = i;
    if (u < 0 || cost[u] === Infinity || u === 1) break;
    done[u] = true;
    for (let v = 1; v < n; v++) {
      if (done[v]) continue;
      const length = Math.hypot(nodes[u][0] - nodes[v][0], nodes[u][1] - nodes[v][1]);
      // O primeiro salto sai do buraco e pode ser longo; os outros, nem curtos nem longos.
      if (length > (u ? hop : R * 2.2 + hop - 60) || (u && length < grid * 0.93)) continue;
      const step = u ? length : Math.max(40, length - R * 1.5);
      const total = cost[u] + step ** 1.35 + 60;
      if (total < cost[v] && isFree(nodes[u], nodes[v], obstacles)) {
        cost[v] = total;
        prev[v] = u;
      }
    }
  }
  if (prev[1] < 0) return null;
  const path: Point[] = [];
  for (let i = prev[1]; i > 0; i = prev[i]) path.unshift(nodes[i]);
  return path;
}

function search(sys: SystemLayout, width: number, id: number): Point[] | null {
  const goal = sys.planets.find((p) => p.game.id === id);
  if (!goal) return null;
  for (const attempt of ATTEMPTS) {
    const obstacles = obstaclesFor(sys, width, goal, attempt.air);
    // Jogo coberto por um obstáculo: nenhum trecho chega nele, nem vale montar a malha.
    const target = planetHome(sys, goal);
    if (!isFree(target, target, obstacles)) continue;
    const nodes = candidates(sys, width, goal, obstacles, attempt);
    const path = shortest(nodes, obstacles, attempt, sys.R);
    if (path) return path;
  }
  return null;
}

// Um layout novo (outra largura ou outros jogos) descarta o que foi calculado para o antigo.
const cache = new WeakMap<SystemLayout, Map<number, Point[] | null>>();

/**
 * Os pontos entre o centro e o jogo `id`. Vazio quando a reta já está livre; `null` quando não há
 * caminho que não passe por cima de outro jogo ou nome.
 */
export function starRoute(sys: SystemLayout, width: number, id: number): Point[] | null {
  let routes = cache.get(sys);
  if (!routes) cache.set(sys, (routes = new Map()));
  let route = routes.get(id);
  if (route === undefined) routes.set(id, (route = search(sys, width, id)));
  return route;
}
