// Planeta em malha de constelação com anel de poeira, tudo em um canvas 2D.
// Ângulos do anel em graus: 0 é a ponta direita e 90 é a frente.

const TILT = -0.3;
const RING_A = 1.84;
const RING_B = 0.47;
const TRAIL_STEPS = 22;

export type Colors = { accent: string; accentText: string; accentHi: string; planet: string };
export type SkyScene = {
  /** Ângulo onde o primeiro passo fica. */
  start: number;
  /** Até onde a luz vai, em graus a partir do começo. */
  target: number;
  /** Ângulo de cada passo, a partir do começo. */
  marks: number[];
  /** Quantos passos já foram respondidos. */
  done: number;
  /** Pontos de jogos acesos no planeta. */
  games: number;
  /** Terminou: o anel fecha com a onda. */
  ready: boolean;
  /** Na busca a luz só acompanha o progresso. */
  follow: boolean;
};
type Spark = { x: number; y: number; vx: number; vy: number; life: number; size: number };
export type SkyState = {
  light: number;
  games: number;
  ready: number;
  wave: number;
  spin: number;
  lastTarget: number;
  from: number;
  tween: number;
  duration: number;
  impulse: number;
  arrival: number;
  arrivalAt: number;
  sparks: Spark[];
  sparkDebt: number;
};

export const createSky = (): SkyState => ({
  light: 0, games: 0, ready: 0, wave: 9, spin: 0, lastTarget: 0, from: 0, tween: 1, duration: 1,
  impulse: 0, arrival: 9, arrivalAt: 0, sparks: [], sparkDebt: 0,
});

/** Ponto do anel em unidades de raio do planeta, a partir do centro. */
export function ringPoint(degrees: number, radius = RING_A): [number, number] {
  const a = (degrees * Math.PI) / 180;
  const x = Math.cos(a) * radius;
  const y = (Math.sin(a) * radius * RING_B) / RING_A;
  return [x * Math.cos(TILT) - y * Math.sin(TILT), x * Math.sin(TILT) + y * Math.cos(TILT)];
}

/** Centro e raio do planeta para o tamanho da tela. */
export function skyPlace(width: number, height: number) {
  const narrow = width < 1040;
  return {
    x: width * (narrow ? 0.73 : 0.715),
    y: height * 0.47,
    k: Math.min(width * (narrow ? 0.122 : 0.134), height * 0.27),
  };
}

const random = (i: number) => {
  const v = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
};
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const wrap = (degrees: number) => ((degrees % 360) + 360) % 360;

type Vec3 = [number, number, number];
const sphere = (count: number, seed: number, jitter: number): Vec3[] =>
  Array.from({ length: count }, (_, i) => {
    const y = clamp(1 - ((i + 0.5) / count) * 2 + (random(i + seed) - 0.5) * jitter, -0.995, 0.995);
    const a = i * 2.39996 + (random(i + seed + 99) - 0.5) * jitter * 5;
    const r = Math.sqrt(1 - y * y);
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });

const MESH = sphere(96, 4, 0.13);
const GAMES = sphere(709, 700, 0.3);
const MESH_SIZE = MESH.map((_, i) => 0.7 + random(i + 31) ** 3 * 1.9);
const WIRES = (() => {
  const list: [number, number][] = [];
  const seen = new Set<number>();
  MESH.forEach((p, i) => {
    MESH.map((q, j) => [j, (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2])
      .filter(([j]) => j !== i)
      .sort((a, b) => a[1] - b[1])
      .slice(0, 2 + (random(i + 8) < 0.35 ? 1 : 0))
      .forEach(([j]) => {
        const key = Math.min(i, j) * 1000 + Math.max(i, j);
        if (seen.has(key)) return;
        seen.add(key);
        list.push([i, j]);
      });
  });
  return list.sort((a, b) => MESH[a[0]][1] - MESH[b[0]][1]);
})();
// Poeira em faixas, com um vão no meio, como em anéis de verdade.
const DUST = Array.from({ length: 1500 }, (_, i) => {
  const band = random(i + 1);
  const radius =
    band < 0.3 ? 1.3 + random(i + 2) * 0.16
      : band < 0.86 ? 1.56 + random(i + 2) * 0.24
        : 1.88 + random(i + 2) ** 2 * 0.2;
  return {
    radius,
    angle: random(i + 3) * 360,
    speed: 5.2 / radius ** 1.5,
    size: random(i + 4) < 0.08 ? 1.9 : 0.8 + random(i + 5) * 0.5,
    alpha: 0.18 + random(i + 6) ** 2 * 0.72,
  };
});
const BACKDROP = Array.from({ length: 260 }, (_, i) => [random(i), random(i + 500), random(i + 40), random(i + 90)]);

const glows = new Map<string, HTMLCanvasElement>();
function glow(color: string) {
  let sprite = glows.get(color);
  if (sprite) return sprite;
  sprite = document.createElement("canvas");
  sprite.width = sprite.height = 128;
  const g = sprite.getContext("2d")!;
  const gradient = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, "#fff");
  gradient.addColorStop(0.07, "#fff");
  gradient.addColorStop(0.16, color + "b0");
  gradient.addColorStop(0.42, color + "2e");
  gradient.addColorStop(1, color + "00");
  g.fillStyle = gradient;
  g.fillRect(0, 0, 128, 128);
  glows.set(color, sprite);
  return sprite;
}

/** Brilho redondo e, com `ray`, a estrela de quatro pontas por cima. */
function star(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number, ray = 0) {
  g.globalAlpha = alpha;
  g.drawImage(glow(color), x - r, y - r, r * 2, r * 2);
  if (!ray) return;
  g.fillStyle = "#fff";
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const q = i % 2 ? ray * 0.075 : i % 4 ? ray * 0.62 : ray;
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
  }
  g.fill();
}

// Passo a passo a luz acelera e freia até a próxima estrela. Na busca ela só acompanha o progresso.
function moveLight(s: SkyState, q: SkyScene, dt: number, calm: boolean) {
  if (calm) {
    s.light = s.lastTarget = q.target;
  } else if (q.follow) {
    s.light += clamp(((q.target - s.light) * dt) / 260, -dt * 0.32, dt * 0.15);
    if (Math.abs(q.target - s.light) < 0.15) s.light = q.target;
    s.lastTarget = q.target;
    s.tween = 1;
  } else {
    if (q.target !== s.lastTarget) {
      s.lastTarget = q.target;
      s.from = s.light;
      s.tween = 0;
      s.duration = q.target < s.light ? 650 : 750 + Math.min(650, (q.target - s.light) * 5);
      if (q.target > s.light) s.impulse = 1;
    }
    if (s.tween < 1) {
      s.tween = Math.min(1, s.tween + dt / s.duration);
      const u = s.tween;
      s.light = lerp(s.from, q.target, u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
      if (s.tween === 1 && q.target > s.from) {
        s.arrival = 0;
        s.arrivalAt = q.target;
      }
    }
  }
}

function advance(s: SkyState, q: SkyScene, dt: number, calm: boolean) {
  s.impulse *= Math.exp(-dt / 700);
  if (s.arrival < 1) s.arrival += dt / 1000;
  s.games = calm ? q.games : lerp(s.games, q.games, 1 - Math.exp(-dt / 160));
  const before = s.ready;
  const closed = q.ready && s.light > 355;
  s.ready = calm ? +q.ready : lerp(s.ready, +closed, 1 - Math.exp(-dt / 600));
  if (closed && before < 0.01 && s.wave > 1) s.wave = 0;
  if (s.wave <= 1) s.wave += dt / 1500;
  if ((!q.ready && s.ready < 0.02) || calm) s.wave = 9;
  s.spin += calm ? 0 : (dt / 1000) * (0.085 + s.impulse * 1.5);
}

type Frame = {
  g: CanvasRenderingContext2D;
  width: number;
  height: number;
  dt: number;
  time: number;
  calm: boolean;
  colors: Colors;
  s: SkyState;
  q: SkyScene;
  x: number;
  y: number;
  k: number;
  /** Quanto a luz está correndo, de 0 a 1. */
  run: number;
  shine: number;
  /** Ângulo da cabeça da luz. */
  head: number;
};

function onRing(f: Frame, degrees: number, radius = RING_A): [number, number] {
  const [a, b] = ringPoint(degrees, radius);
  return [f.x + a * f.k, f.y + b * f.k];
}

function drawBackdrop(f: Frame) {
  const { g, x, y, k, colors } = f;
  for (const [a, b, z, o] of BACKDROP) {
    g.globalAlpha = (0.12 + o * 0.5) * (f.calm ? 1 : 0.75 + 0.25 * Math.sin(f.time / (900 + z * 1500) + z * 40));
    g.fillStyle = "#fff";
    const size = z < 0.08 ? 2 : 1.1;
    g.fillRect(a * f.width, b * f.height, size, size);
  }
  const haze = g.createRadialGradient(x, y, k * 0.6, x, y, k * 2.7);
  haze.addColorStop(0, colors.accent + "66");
  haze.addColorStop(0.4, colors.accent + "22");
  haze.addColorStop(1, colors.accent + "00");
  g.globalAlpha = f.shine;
  g.fillStyle = haze;
  g.fillRect(0, 0, f.width, f.height);
}

function drawDust(f: Frame, front: boolean) {
  const { g, run } = f;
  for (const p of DUST) {
    const a = (p.angle + (f.time / 1000) * p.speed) % 360;
    if (a < 180 !== front) continue;
    const stir = run > 0.02 ? run * Math.exp(-(((((a - f.head + 540) % 360) - 180) / 17) ** 2)) : 0;
    const [x, y] = onRing(f, a, p.radius * (1 + stir * 0.07 * (p.radius > 1.7 ? 1 : -0.6)));
    const depth = Math.sin((a * Math.PI) / 180);
    g.globalAlpha = Math.min(1, stir * 0.8 + p.alpha * (front ? 0.62 + depth * 0.38 : 0.55 + depth * 0.3) * (0.62 + f.shine * 0.5));
    g.fillStyle = p.size > 1.5 ? "#fff" : f.colors.accentHi;
    g.fillRect(x, y, p.size, p.size);
  }
}

// A linha acompanha a órbita; a metade de trás é desenhada antes do planeta, que a esconde.
function drawLine(f: Frame, front: boolean) {
  const { g, s, q, colors } = f;
  const arc = (from: number, to: number) => {
    g.beginPath();
    let drawing = false;
    for (let d = from; d <= to + 0.01; d += 2) {
      const a = wrap(q.start - Math.min(d, to));
      if (a <= 180 !== front) {
        drawing = false;
        continue;
      }
      const [x, y] = onRing(f, a);
      if (drawing) g.lineTo(x, y);
      else g.moveTo(x, y);
      drawing = true;
    }
  };
  arc(0, 360);
  g.globalAlpha = front ? 0.3 : 0.16;
  g.lineWidth = 1;
  g.strokeStyle = "#fff";
  g.stroke();
  if (s.light < 0.5) return;
  arc(0, s.light);
  g.lineCap = "round";
  g.strokeStyle = colors.accent;
  g.globalAlpha = 0.2 + s.ready * 0.12;
  g.lineWidth = 11;
  g.stroke();
  g.globalAlpha = 0.45;
  g.lineWidth = 5;
  g.stroke();
  g.globalAlpha = front ? 1 : 0.7;
  g.strokeStyle = colors.accentHi;
  g.lineWidth = 2;
  g.stroke();
}

function drawMarks(f: Frame, front: boolean) {
  const { g, s, q, colors, calm } = f;
  q.marks.forEach((d, i) => {
    const a = wrap(q.start - d);
    if (a <= 180 !== front) return;
    const [x, y] = onRing(f, a);
    const on = i < q.done && s.light >= d - 1;
    const current = i === q.done;
    if (current && !calm) {
      const v = (f.time / 1900) % 1;
      g.globalAlpha = (1 - v) * 0.8;
      g.strokeStyle = colors.accentText;
      g.lineWidth = 1.4;
      g.beginPath();
      g.arc(x, y, 9 + v * 20, 0, 7);
      g.stroke();
    }
    star(
      g, x, y, on ? 26 : current ? 34 : 15, colors.accentText, on || current ? 1 : 0.8,
      on ? 11 : current ? 16 + (calm ? 0 : Math.sin(f.time / 420) * 2) : 5.5,
    );
  });
}

// Cauda da luz, mais larga e clara perto da cabeça.
function drawTail(f: Frame, front: boolean) {
  const { g, s, q, colors, run } = f;
  if (run < 0.03) return;
  g.lineCap = "round";
  const size = Math.min(58, s.light);
  const layers = [[16, 0.2, colors.accent], [7, 0.45, colors.accentText], [3, 1, "#fff"]] as const;
  for (let i = 0; i < TRAIL_STEPS; i++) {
    const a0 = wrap(q.start - (s.light - size * (1 - i / TRAIL_STEPS)));
    if (a0 <= 180 !== front) continue;
    const [ax, ay] = onRing(f, a0);
    const [bx, by] = onRing(f, a0 - size / TRAIL_STEPS);
    const v = ((i + 1) / TRAIL_STEPS) ** 2;
    for (const [width, alpha, color] of layers) {
      g.globalAlpha = alpha * v * run;
      g.lineWidth = Math.max(1, width * v);
      g.strokeStyle = color;
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      g.stroke();
    }
  }
}

// A estrela alcançada explode em luz e solta uma onda curta.
function drawArrival(f: Frame, front: boolean) {
  const { g, s, q, colors } = f;
  if (s.arrival >= 1) return;
  const a = wrap(q.start - s.arrivalAt);
  if (a <= 180 !== front) return;
  const [x, y] = onRing(f, a);
  const v = 1 - (1 - s.arrival) ** 3;
  star(g, x, y, 40 + v * 70, colors.accentText, (1 - v) * 0.95, 14 + (1 - v) * 40);
  g.lineWidth = 2.4 * (1 - v) + 0.4;
  g.strokeStyle = colors.accentHi;
  g.globalAlpha = 1 - v;
  g.beginPath();
  g.ellipse(x, y, 10 + v * 58, (10 + v * 58) * 0.42, TILT, 0, 7);
  g.stroke();
}

function drawRingHalf(f: Frame, front: boolean) {
  drawDust(f, front);
  drawLine(f, front);
  drawTail(f, front);
  drawMarks(f, front);
  drawArrival(f, front);
}

function drawBody(f: Frame) {
  const { g, x, y, k, colors } = f;
  g.globalAlpha = 1;
  g.beginPath();
  g.arc(x, y, k, 0, 7);
  g.fillStyle = colors.planet;
  g.fill();
  g.save();
  g.clip();
  const light = g.createRadialGradient(x - k * 0.5, y - k * 0.62, 0, x - k * 0.5, y - k * 0.62, k * 1.75);
  light.addColorStop(0, colors.accent + "8c");
  light.addColorStop(0.42, colors.accent + "30");
  light.addColorStop(1, colors.accent + "00");
  g.fillStyle = light;
  g.globalAlpha = 0.6 + f.shine * 0.4;
  g.fillRect(x - k, y - k, k * 2, k * 2);
  g.restore();
}

/** Gira um ponto da esfera e leva para a tela; o terceiro valor é a profundidade. */
function rotator(f: Frame) {
  const ci = Math.cos(TILT), si = Math.sin(TILT), cx = Math.cos(0.25), sx = Math.sin(0.25);
  const cg = Math.cos(f.s.spin), sg = Math.sin(f.s.spin);
  return ([a, b, d]: Vec3): Vec3 => {
    const x = a * cg + d * sg;
    const z0 = d * cg - a * sg;
    const y = b * cx - z0 * sx;
    const z = b * sx + z0 * cx;
    return [f.x + (x * ci - y * si) * f.k * 0.985, f.y + (x * si + y * ci) * f.k * 0.985, z];
  };
}

// Fios em 8 traços: apagados ou acesos, em 4 faixas de profundidade.
function drawMesh(f: Frame, points: Vec3[]) {
  const { g, s, colors } = f;
  const lit = WIRES.length * (0.04 + (s.light / 360) * 0.96) * (s.light > 0 ? 1 : 0);
  for (let group = 0; group < 8; group++) {
    g.beginPath();
    let any = false;
    WIRES.forEach(([i, j], n) => {
      const z = (points[i][2] + points[j][2]) / 2;
      const on = WIRES.length - n <= lit ? 1 : 0;
      if (on * 4 + clamp(Math.floor((z + 1) * 2), 0, 3) !== group) return;
      any = true;
      g.moveTo(points[i][0], points[i][1]);
      g.lineTo(points[j][0], points[j][1]);
    });
    if (!any) continue;
    const depth = group % 4;
    const on = group > 3;
    g.globalAlpha = on ? [0.07, 0.13, 0.5, 0.85][depth] : [0.04, 0.06, 0.2, 0.32][depth];
    g.strokeStyle = on ? colors.accentText : colors.accentHi;
    g.lineWidth = on && depth > 1 ? 1.25 : 1;
    g.stroke();
  }
  points.forEach(([x, y, z], i) => {
    if (z < -0.1) {
      g.globalAlpha = 0.14;
      g.fillStyle = colors.accentHi;
      g.fillRect(x, y, 1.2, 1.2);
      return;
    }
    star(g, x, y, MESH_SIZE[i] * (4.2 + f.shine * 2.4), colors.accentText, clamp(0.35 + z * 0.75));
  });
}

function drawGames(f: Frame, rotate: (p: Vec3) => Vec3) {
  const { g, s } = f;
  g.fillStyle = "#fff";
  const count = Math.floor(s.games);
  for (let i = 0; i < count; i++) {
    const [x, y, z] = rotate(GAMES[(i * 277) % 709]);
    if (z < 0) continue;
    const born = clamp((s.games - i) / 14);
    const size = 0.9 + random(i + 7) * 1.1 + (1 - born) * 3;
    g.globalAlpha = clamp(z * 1.6) * (0.35 + random(i + 3) * 0.6);
    g.beginPath();
    g.arc(x, y, size / 1.6, 0, 7);
    g.fill();
  }
}

// Luz na borda do planeta.
function drawRim(f: Frame) {
  const { g, x, y, k, colors } = f;
  const gradient = g.createConicGradient(-2.25 + Math.PI, x, y);
  const stops = [[0, "00"], [0.24, "12"], [0.42, "a0"], [0.5, "ff"], [0.58, "a0"], [0.76, "12"], [1, "00"]] as const;
  stops.forEach(([offset, alpha]) => gradient.addColorStop(offset, colors.accentText + alpha));
  g.strokeStyle = gradient;
  for (const [width, alpha, out] of [[16, 0.13, 6], [7, 0.3, 2.5], [1.8, 1, 0]]) {
    g.lineWidth = width;
    g.globalAlpha = alpha * (0.65 + f.shine * 0.35);
    g.beginPath();
    g.arc(x, y, k + out, 0, 7);
    g.stroke();
  }
}

// Faíscas e a cabeça da luz, escondidas quando passam atrás do planeta.
function drawHead(f: Frame) {
  const { g, s, q, colors, run, dt } = f;
  const [hx, hy] = onRing(f, f.head);
  const visible = f.head <= 180 || Math.hypot(hx - f.x, hy - f.y) > f.k;
  if (run > 0.1 && visible) {
    s.sparkDebt += dt * 0.09 * run;
    const [bx, by] = onRing(f, f.head + 2);
    const length = Math.hypot(bx - hx, by - hy) || 1;
    while (s.sparkDebt > 1) {
      s.sparkDebt--;
      const e = (Math.random() - 0.5) * 1.5;
      const speed = 0.02 + Math.random() * 0.05;
      s.sparks.push({
        x: hx,
        y: hy,
        vx: ((bx - hx) / length) * speed + e * 0.05,
        vy: ((by - hy) / length) * speed + (Math.random() - 0.5) * 0.075,
        life: 1,
        size: 1 + Math.random() * 1.6,
      });
    }
  }
  g.fillStyle = colors.accentHi;
  s.sparks = s.sparks.filter((p) => {
    p.life -= dt / 950;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.life <= 0) return false;
    g.globalAlpha = p.life;
    g.fillRect(p.x, p.y, p.size, p.size);
    return true;
  });
  if (Math.abs(q.target - s.light) > 0.4 && visible) star(g, hx, hy, 40 + run * 26, colors.accentText, 1, 18 + run * 12);
}

function drawWave(f: Frame) {
  const { g, s, colors } = f;
  if (s.wave > 1) return;
  const v = 1 - (1 - s.wave) ** 3;
  g.globalAlpha = (1 - s.wave) * 0.7;
  g.strokeStyle = colors.accentText;
  g.lineWidth = 2;
  g.beginPath();
  for (let a = 0; a <= 360; a += 4) {
    const [x, y] = onRing(f, a, RING_A * (1 + v * 0.75));
    if (a) g.lineTo(x, y);
    else g.moveTo(x, y);
  }
  g.stroke();
}

/** Um quadro do céu. `dt` em ms; com `calm` nada se move. */
export function drawSky(
  g: CanvasRenderingContext2D,
  width: number,
  height: number,
  now: number,
  dt: number,
  colors: Colors,
  s: SkyState,
  q: SkyScene,
  calm: boolean,
) {
  const before = s.light;
  moveLight(s, q, dt, calm);
  const speed = dt ? (s.light - before) / dt : 0;
  advance(s, q, dt, calm);
  const f: Frame = {
    g, width, height, dt, calm, colors, s, q,
    ...skyPlace(width, height),
    time: calm ? 0 : now,
    run: clamp(speed / 0.07),
    shine: 0.42 + (s.light / 360) * 0.4 + s.ready * 0.18,
    head: wrap(q.start - s.light),
  };
  drawBackdrop(f);
  drawRingHalf(f, false);
  drawBody(f);
  const rotate = rotator(f);
  drawMesh(f, MESH.map(rotate));
  drawGames(f, rotate);
  drawRim(f);
  drawRingHalf(f, true);
  drawHead(f);
  drawWave(f);
  g.globalAlpha = 1;
}
