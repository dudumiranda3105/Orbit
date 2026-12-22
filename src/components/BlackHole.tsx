import { useEffect, useRef } from "react";
import { accentPalette, DEFAULT_ACCENT, parseHex } from "../lib/accent";

export interface BlackHoleProps {
  unlocked: number;
  total: number;
}

type Rgb = [number, number, number];

function rgba([r, g, b]: Rgb, alpha: number): string {
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function rgb([r, g, b]: Rgb): string {
  return `rgb(${r}, ${g}, ${b})`;
}

function readThemeColors(el: HTMLElement): {
  ac: Rgb;
  act: Rgb;
  acHi: Rgb;
} {
  const style = getComputedStyle(el);
  const rootStyle = getComputedStyle(document.documentElement);
  const rawAccent =
    style.getPropertyValue("--accent").trim() ||
    rootStyle.getPropertyValue("--accent").trim() ||
    DEFAULT_ACCENT;
  const fallback = accentPalette(rawAccent, "dark");
  const rawText =
    style.getPropertyValue("--accent-text").trim() ||
    rootStyle.getPropertyValue("--accent-text").trim() ||
    fallback.accentText;
  const rawHi =
    style.getPropertyValue("--accent-hi").trim() ||
    rootStyle.getPropertyValue("--accent-hi").trim() ||
    fallback.accentHi;

  const ac = parseHex(rawAccent);
  let act = parseHex(rawText);
  const acHi = parseHex(rawHi);

  // O fundo do buraco negro é sempre escuro; garante brilho legível para os pontos no tema claro
  const brightness = 0.2126 * act[0] + 0.7152 * act[1] + 0.0722 * act[2];
  if (brightness < 110) {
    act = [
      Math.round((act[0] + acHi[0]) / 2),
      Math.round((act[1] + acHi[1]) / 2),
      Math.round((act[2] + acHi[2]) / 2),
    ];
  }

  return { ac, act, acHi };
}

export function BlackHole({ unlocked, total }: BlackHoleProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const safeTotal = Math.max(0, total);
  const got = Math.max(0, Math.min(unlocked, safeTotal));
  const remaining = Math.max(0, safeTotal - got);

  useEffect(() => {
    const wrap = wrapRef.current;
    const cv = canvasRef.current;
    if (!wrap || !cv) return;

    const W = 560;
    const H = 380;
    const cx = W / 2;
    const cy = H / 2;
    const R = 66;
    const k = 0.24;
    const rot = (-12 * Math.PI) / 180;

    let ctx: CanvasRenderingContext2D | null = null;
    const isUnmockedJsdom =
      typeof navigator !== "undefined" &&
      /jsdom/i.test(navigator.userAgent) &&
      !("_isMockFunction" in cv.getContext);
    if (!isUnmockedJsdom) {
      try {
        ctx = cv.getContext("2d");
      } catch {
        ctx = null;
      }
    }

    let dpr = 1;
    if (ctx) {
      dpr = Math.min(
        2,
        (typeof window !== "undefined" && window.devicePixelRatio) || 1,
      );
      cv.width = W * dpr;
      cv.height = H * dpr;
      ctx.scale(dpr, dpr);
    }

    let colors = readThemeColors(wrap);
    const canCacheLayers = Boolean(ctx && typeof ctx.drawImage === "function");
    let backLayer: HTMLCanvasElement | null = null;
    let frontLayer: HTMLCanvasElement | null = null;

    const project = (r: number, a: number): [number, number] => {
      const x = r * Math.cos(a);
      const y = r * Math.sin(a) * k;
      return [
        cx + x * Math.cos(rot) - y * Math.sin(rot),
        cy + x * Math.sin(rot) + y * Math.cos(rot),
      ];
    };

    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };

    interface OrbitDot {
      on: boolean;
      last: boolean;
      a: number;
      start: number;
      end: number;
      delay: number;
    }

    const dots: OrbitDot[] = [];
    for (let i = 0; i < safeTotal; i++) {
      const on = i < got;
      const end = on
        ? R * (1.3 + 1.0 * (i / Math.max(1, got)))
        : R * (2.85 + rnd() * 0.4);
      dots.push({
        on,
        last: got > 0 && i === got - 1,
        a: rnd() * Math.PI * 2,
        start: R * (2.9 + rnd() * 0.4),
        end,
        delay: on ? i * 55 : 0,
      });
    }

    const mql =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let reduce = Boolean(mql?.matches);

    const drawDisk = (c: CanvasRenderingContext2D, from: number, to: number) => {
      for (let j = 0; j < 28; j++) {
        const r = R * (1.18 + j * 0.05);
        const al = (1 - j / 28) * 0.7;
        c.beginPath();
        c.ellipse(cx, cy, r, r * k, rot, from, to);
        c.strokeStyle =
          j < 4 ? rgba(colors.acHi, al + 0.2) : rgba(colors.ac, al);
        c.lineWidth = j < 4 ? 1.6 : 2.2;
        c.stroke();
      }
    };

    const drawDot = (
      c: CanvasRenderingContext2D,
      d: OrbitDot,
      r: number,
    ) => {
      const [x, y] = project(r, d.a);
      c.beginPath();
      c.arc(x, y, d.last ? 5.5 : d.on ? 3.4 : 2.4, 0, Math.PI * 2);
      c.fillStyle = d.last
        ? "#fff"
        : d.on
          ? rgb(colors.act)
          : "rgba(255, 255, 255, 0.45)";
      c.fill();
      if (d.last) {
        c.beginPath();
        c.arc(x, y, 9, 0, Math.PI * 2);
        c.strokeStyle = rgba(colors.ac, 0.8);
        c.lineWidth = 1.5;
        c.stroke();
      }
    };

    const drawBackStatic = (c: CanvasRenderingContext2D) => {
      // Órbita das que faltam
      c.beginPath();
      c.ellipse(cx, cy, R * 3.05, R * 3.05 * k, rot, 0, Math.PI * 2);
      c.strokeStyle = "rgba(255, 255, 255, 0.12)";
      c.lineWidth = 1;
      c.stroke();

      const acCss = rgb(colors.ac);

      // Metade de trás do disco
      c.save();
      c.shadowColor = acCss;
      c.shadowBlur = 18;
      drawDisk(c, Math.PI, Math.PI * 2);
      c.restore();
    };

    const drawFrontStatic = (c: CanvasRenderingContext2D) => {
      const acCss = rgb(colors.ac);

      // Lente gravitacional: luz dobrada por cima e por baixo do buraco
      c.save();
      c.shadowColor = acCss;
      c.shadowBlur = 22;
      for (let j = 0; j < 9; j++) {
        c.beginPath();
        c.ellipse(
          cx,
          cy,
          R * (1.22 + j * 0.05),
          R * (1.12 + j * 0.06),
          rot,
          Math.PI,
          Math.PI * 2,
        );
        c.strokeStyle =
          j < 2
            ? rgba(colors.acHi, 0.75 - j * 0.2)
            : rgba(colors.ac, 0.55 - j * 0.05);
        c.lineWidth = j < 2 ? 2 : 2.4;
        c.stroke();

        c.beginPath();
        c.ellipse(
          cx,
          cy,
          R * (1.14 + j * 0.03),
          R * (1.08 + j * 0.035),
          rot,
          0,
          Math.PI,
        );
        c.strokeStyle = rgba(colors.ac, 0.22 - j * 0.02);
        c.lineWidth = 1.6;
        c.stroke();
      }
      c.restore();

      // Anel de fótons e horizonte de eventos
      c.beginPath();
      c.arc(cx, cy, R * 1.04, 0, Math.PI * 2);
      c.strokeStyle = rgba(colors.acHi, 0.85);
      c.lineWidth = 1.6;
      c.stroke();

      c.beginPath();
      c.arc(cx, cy, R, 0, Math.PI * 2);
      c.fillStyle = "#050506";
      c.fill();

      // Metade da frente passa por cima do buraco
      c.save();
      c.shadowColor = acCss;
      c.shadowBlur = 18;
      drawDisk(c, 0, Math.PI);
      c.restore();
    };

    const rebuildLayers = () => {
      if (!canCacheLayers || typeof document === "undefined") return;
      const makeLayer = () => {
        const layer = document.createElement("canvas");
        layer.width = W * dpr;
        layer.height = H * dpr;
        const lctx = layer.getContext("2d");
        if (lctx) lctx.scale(dpr, dpr);
        return { layer, lctx };
      };
      const back = makeLayer();
      const front = makeLayer();
      if (back.lctx) drawBackStatic(back.lctx);
      if (front.lctx) drawFrontStatic(front.lctx);
      backLayer = back.layer;
      frontLayer = front.layer;
    };

    rebuildLayers();

    let elapsedMs = 0;
    let lastNow: number | null = null;
    let rafId: number | null = null;
    let inView = true;

    const renderScene = (advanceAngles: boolean) => {
      const pos = dots.map((d) => {
        const p = reduce
          ? 1
          : Math.min(1, Math.max(0, (elapsedMs - 600 - d.delay) / 1800));
        const e = 1 - Math.pow(1 - p, 3);
        const r = d.on ? d.start + (d.end - d.start) * e : d.end;
        if (advanceAngles && !reduce) {
          d.a += 0.012 * Math.pow((R * 1.4) / r, 1.5);
        }
        return r;
      });

      if (!ctx) return;

      ctx.clearRect(0, 0, W, H);
      if (backLayer) {
        ctx.drawImage(backLayer, 0, 0, W, H);
      } else {
        drawBackStatic(ctx);
      }

      dots.forEach((d, i) => {
        if (Math.sin(d.a) < 0) drawDot(ctx, d, pos[i]);
      });

      if (frontLayer) {
        ctx.drawImage(frontLayer, 0, 0, W, H);
      } else {
        drawFrontStatic(ctx);
      }

      dots.forEach((d, i) => {
        if (Math.sin(d.a) >= 0) drawDot(ctx, d, pos[i]);
      });
    };

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastNow = null;
    };

    const frame = (now: number) => {
      rafId = null;
      if (reduce || document.hidden || !inView) {
        lastNow = null;
        return;
      }
      if (lastNow === null) {
        lastNow = now;
      }
      const dt = Math.min(100, Math.max(0, now - lastNow));
      lastNow = now;
      elapsedMs += dt;
      renderScene(true);
      if (!reduce && !document.hidden && inView) {
        rafId = requestAnimationFrame(frame);
      }
    };

    const startOrDraw = () => {
      if (reduce || document.hidden || !inView) {
        stopLoop();
        renderScene(false);
        return;
      }
      if (rafId === null) {
        lastNow = null;
        rafId = requestAnimationFrame(frame);
      }
    };

    const onVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startOrDraw();
      }
    };

    const onMotionChange = (ev: MediaQueryListEvent) => {
      reduce = ev.matches;
      startOrDraw();
    };

    const intersection =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            inView = entries.some((e) => e.isIntersecting);
            if (!inView) {
              stopLoop();
            } else {
              startOrDraw();
            }
          })
        : null;
    intersection?.observe(wrap);

    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            colors = readThemeColors(wrap);
            rebuildLayers();
            if (reduce || document.hidden || !inView) {
              renderScene(false);
            }
          })
        : null;

    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "data-theme", "class"],
    });
    document.addEventListener("visibilitychange", onVisibility);
    mql?.addEventListener?.("change", onMotionChange);

    startOrDraw();

    return () => {
      stopLoop();
      intersection?.disconnect();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      mql?.removeEventListener?.("change", onMotionChange);
    };
  }, [got, safeTotal]);

  return (
    <div className="black-hole" ref={wrapRef}>
      <div className="orbit" aria-label={`${got} de ${safeTotal} conquistas`}>
        <canvas ref={canvasRef} />
        <div className="core">
          <div className="num">
            {got}
            <span>/{safeTotal}</span>
          </div>
        </div>
      </div>
      <div className="legend">
        <span>
          <i className="pulled" />
          {got} puxadas
        </span>
        <span>
          <i className="orbiting" />
          {remaining} ainda orbitando
        </span>
      </div>
    </div>
  );
}
