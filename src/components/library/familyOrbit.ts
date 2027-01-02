import type { FamilyOwner } from "../../lib/services/api";

// Tudo no sistema da família anda sobre a mesma curva: alta no centro, baixa nas pontas.
export const ORBIT_APEX = 128;
export const ORBIT_EDGE = 222;
export const ORBIT_HEIGHT = 262;
/** Raio da sombra do buraco negro. */
export const HOLE_SHADOW = 50;
/** Onde a curva começa, a partir do centro: nas pontas do disco do buraco. */
const HORIZON_GAP = 84;
/** Numa janela larga os planetas não se espalham além disto. */
const PLANETS_WIDTH = 1240;

export const orbitY = (x: number, width: number) =>
  ORBIT_APEX + ((x - width / 2) / (width / 2)) ** 2 * (ORBIT_EDGE - ORBIT_APEX);

/** Posição do membro `index`: a primeira metade fica à esquerda do buraco negro. */
export function planetX(index: number, count: number, width: number) {
  const usable = Math.min(width, PLANETS_WIDTH);
  const half = Math.ceil(count / 2);
  const left = index < half;
  const side = left ? half : count - half;
  const k = left ? half - 1 - index : index - half;
  const gap = Math.max(158, usable * 0.16);
  const step = side > 1 ? (usable / 2 - gap - 58) / (side - 1) : 0;
  return width / 2 + (left ? -1 : 1) * (gap + k * step);
}

/** A curva do horizonte, dos dois lados do buraco até as bordas. */
export function horizonPath(width: number) {
  const middle = width / 2;
  return [-1, 1]
    .map((side) => {
      const points = Array.from({ length: 41 }, (_, i) => {
        const x = middle + side * (HORIZON_GAP + ((middle - HORIZON_GAP) * i) / 40);
        return `${x.toFixed(1)} ${orbitY(x, width).toFixed(1)}`;
      });
      return "M" + points.join("L");
    })
    .join("");
}

/** União por steamId dos membros já vistos. Devolve `seen` se nada mudou. */
export function mergeMembers(seen: FamilyOwner[], games?: { sharedBy?: FamilyOwner[] }[]) {
  const map = new Map(seen.map((m) => [m.steamId, m]));
  let changed = false;
  for (const game of games ?? []) {
    for (const owner of game.sharedBy ?? []) {
      const old = map.get(owner.steamId);
      if (old && old.name === owner.name && old.avatar === owner.avatar) continue;
      map.set(owner.steamId, owner);
      changed = true;
    }
  }
  return changed
    ? Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
    : seen;
}
