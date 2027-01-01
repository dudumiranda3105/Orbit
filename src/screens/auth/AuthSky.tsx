import { useLayoutEffect, useRef } from "react";
import { canLoop, useLoop } from "../../lib/hooks/useLoop";
import { createSky, drawSky, type SkyScene } from "./sky";

/** O céu atrás da tela de entrada. Com movimento reduzido desenha parado a cada mudança. */
export function AuthSky({ scene, onClosed }: { scene: SkyScene; onClosed: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const state = useRef(createSky());

  const reported = useRef(false);

  /** Avisa uma vez quando o anel fecha. */
  function report() {
    if (reported.current || !scene.ready) return;
    reported.current = true;
    onClosed();
  }

  function paint(dt: number, now: number) {
    const canvas = ref.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    const { clientWidth: width, clientHeight: height } = canvas;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, height);
    const style = getComputedStyle(canvas);
    const token = (name: string) => style.getPropertyValue(name).trim();
    const colors = {
      accent: token("--accent"),
      accentText: token("--accent-text"),
      accentHi: token("--accent-hi"),
      planet: token("--auth-planet"),
    };
    // sem os tokens (CSS ainda não carregado) não há cor para os gradientes
    if (!colors.accent) return;
    drawSky(g, width, height, now, dt, colors, state.current, scene, !canLoop());
    if (state.current.light > 355) report();
  }

  useLoop(ref, paint);
  useLayoutEffect(() => {
    if (canLoop()) return;
    paint(0, 0);
    // parado, o anel já está fechado assim que termina
    report();
  });

  return <canvas ref={ref} className="auth-sky" aria-hidden="true" />;
}
