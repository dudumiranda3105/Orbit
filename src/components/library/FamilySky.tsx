/** O céu da família: uma estrela por jogo à vista, puxadas pelo buraco a cada troca. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { canLoop, useLoop } from "../../lib/hooks/useLoop";
import { useAccentKey } from "../../lib/hooks/useAccentKey";
import { HOLE_SHADOW, ORBIT_APEX, ORBIT_HEIGHT, orbitY } from "./familyOrbit";
import { noise } from "../home/starRoute";

const MAX_STARS = 240;
/** Tempo da troca, em que o céu anima a cada quadro. */
const BUSY_MS = 2600;

interface Star {
  x: number;
  y: number;
  /** De onde ela é sugada; `fromX` negativo é estrela que ainda não existia. */
  fromX: number;
  fromY: number;
  /** Onde foi desenhada por último; `px` negativo é nunca desenhada. */
  px: number;
  py: number;
  size: number;
  delay: number;
  phase: number;
}

// As estrelas saem do buraco uma vez por execução do app.
let skyBorn = false;

/** Espalha as estrelas acima do horizonte, juntas em `focus` quando há alguém escolhido. */
function scatter(selected: string | null, width: number, focus: number): Star[] {
  const seed = selected ? Number(selected.slice(-6)) || 0 : 7;
  return Array.from({ length: MAX_STARS }, (_, i) => {
    const spread = (noise(seed + i * 2.3) + noise(seed + i * 5.9) + noise(seed + i * 7.7)) / 1.5 - 1;
    let x = selected ? focus + spread * width * 0.42 : noise(seed + i * 1.7) * width;
    if (x < 4 || x > width - 4) x = noise(seed + i * 9.1) * width;
    const bottom = orbitY(x, width) - 12;
    return {
      x,
      y: 6 + noise(seed + i * 3.3) * (bottom - 6),
      fromX: -1,
      fromY: ORBIT_APEX,
      px: -1,
      py: ORBIT_APEX,
      size: noise(i * 4.1) ** 3,
      delay: noise(i * 6.7),
      phase: i * 2.4,
    };
  });
}

export function FamilySky({
  width,
  count,
  selected,
  focus,
}: {
  width: number;
  count: number;
  selected: string | null;
  /** Onde as estrelas se juntam. */
  focus: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const accentKey = useAccentKey();
  const [enter] = useState(() => !skyBorn && selected === null);
  const sky = useRef({
    stars: [] as Star[],
    selected: (enter ? undefined : selected) as string | null | undefined,
    changedAt: -Infinity,
    shown: enter ? 0 : Math.min(MAX_STARS, count),
    color: "",
    last: 0,
  }).current;

  function paint(now: number) {
    const el = canvas.current;
    const g = el?.getContext("2d");
    if (!el || !g) return;
    const moving = canLoop();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (el.width !== Math.round(width * dpr) || el.height !== Math.round(ORBIT_HEIGHT * dpr)) {
      el.width = Math.round(width * dpr);
      el.height = Math.round(ORBIT_HEIGHT * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, ORBIT_HEIGHT);
    g.fillStyle = sky.color;

    const middle = width / 2;
    const elapsed = moving ? now - sky.changedAt : Infinity;
    sky.shown += (Math.min(MAX_STARS, count) - sky.shown) * (moving ? 0.08 : 1);
    sky.stars.forEach((s, i) => {
      let x: number;
      let y: number;
      let alpha = 1;
      const sucking = elapsed - s.delay * 160;
      if (sucking < 430) {
        // cai no buraco, girando
        const e = Math.max(0, sucking / 430) ** 2.4;
        const turn = e * 1.5;
        const dx = (s.fromX - middle) * (1 - e);
        const dy = (s.fromY - ORBIT_APEX) * (1 - e);
        x = middle + dx * Math.cos(turn) - dy * Math.sin(turn) * 2;
        y = ORBIT_APEX + dy * Math.cos(turn) + (dx * Math.sin(turn)) / 5;
        alpha = s.fromX < 0 ? 0 : 1 - e * 0.5;
      } else {
        // sai do buraco para o lugar novo
        const v = Math.min(1, Math.max(0, (elapsed - 520 - s.delay * 520) / 1000));
        const e = 1 - (1 - v) ** 4;
        x = middle + (s.x - middle) * e;
        y = ORBIT_APEX + (s.y - ORBIT_APEX) * e;
        alpha = Math.min(1, v * 2);
      }
      // a que ainda não existia segue assim enquanto é sugada, invisível
      if (sucking >= 430 || s.fromX >= 0) {
        s.px = x;
        s.py = y;
      }
      if (Math.hypot(x - middle, y - ORBIT_APEX) < HOLE_SHADOW + 3) return;
      const visible = Math.max(0, Math.min(1, sky.shown - i));
      const twinkle = moving ? 0.72 + 0.28 * Math.sin(now / 900 + s.phase) : 1;
      g.globalAlpha = alpha * visible * (0.32 + 0.5 * s.size) * twinkle;
      g.beginPath();
      g.arc(x, y, 0.6 + s.size * 0.95, 0, 7);
      g.fill();
    });
    g.globalAlpha = 1;
  }

  useLayoutEffect(() => {
    const changed = sky.selected !== selected;
    const old = sky.stars;
    sky.stars = scatter(selected, width, focus).map((star, i) => ({
      ...star,
      // na troca, sai de onde está desenhada, mesmo no meio de outra troca
      fromX: (changed ? old[i]?.px : old[i]?.fromX) ?? -1,
      fromY: (changed ? old[i]?.py : old[i]?.fromY) ?? ORBIT_APEX,
      px: old[i]?.px ?? -1,
      py: old[i]?.py ?? ORBIT_APEX,
    }));
    if (changed) sky.changedAt = performance.now();
    sky.selected = selected;
    skyBorn = true;
    paint(performance.now());
  }, [selected, width, focus]);

  // A cor é lida uma vez por cor de destaque, não a cada quadro.
  useEffect(() => {
    sky.color = getComputedStyle(document.documentElement).getPropertyValue("--accent-text").trim();
    paint(performance.now());
  }, [accentKey]);

  // Sem movimento não há laço: redesenha a cada render.
  useLayoutEffect(() => {
    if (!canLoop()) paint(0);
  });

  useLoop(canvas, (_, now) => {
    // Em repouso, uns 25 quadros por segundo.
    if (now - sky.last < (now - sky.changedAt < BUSY_MS ? 7 : 40)) return;
    sky.last = now;
    paint(now);
  });

  return (
    <canvas
      ref={canvas}
      className="fs-stars"
      style={{ width, height: ORBIT_HEIGHT }}
      aria-hidden="true"
    />
  );
}
