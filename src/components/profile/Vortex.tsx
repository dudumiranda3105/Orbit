import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { canLoop, useLoop } from "../../lib/hooks/useLoop";
import { useAccentKey } from "../../lib/hooks/useAccentKey";
import { cssRgb } from "../../ui/webgl/blackHoleGl";
import {
  createVortexRenderer,
  VORTEX_EXT,
  type VortexColors,
  type VortexRenderer,
} from "../../ui/webgl/vortexGl";
import "./Vortex.css";

const colors = (): VortexColors => {
  const root = document.documentElement;
  return {
    col: cssRgb(getComputedStyle(root).getPropertyValue("--accent-text")),
    hot: [1, 1, 1],
  };
};

/**
 * O buraco negro visto de cima, centrado no ponto onde é posto. `shadow` é o raio da sombra em
 * px e `mouse` vai de -0,5 a 0,5.
 */
export function Vortex({
  shadow,
  mouse,
}: {
  shadow: number;
  mouse: RefObject<{ x: number; y: number }>;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const renderer = useRef<VortexRenderer | null>(null);
  const [supported, setSupported] = useState(true);
  const accentKey = useAccentKey();
  const size = Math.round(shadow * VORTEX_EXT * 2);
  // Nasce com um clarão; sem laço ele nunca apagaria.
  const state = useRef({ t: 8, flash: canLoop() ? 1 : 0, x: 0, y: 0, wait: 0 });

  const draw = useCallback(
    (dt: number) => {
      const s = state.current;
      const k = 1 - Math.exp(-dt / 300);
      s.flash *= Math.exp(-dt / 700);
      s.t += (dt / 1000) * (1 + s.flash * 4);
      s.x += (mouse.current.x - s.x) * k;
      s.y += (mouse.current.y - s.y) * k;
      renderer.current?.draw({ t: s.t, flash: s.flash, mx: s.x, my: s.y });
    },
    [mouse],
  );

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    // Canvas novo a cada montagem: o contexto liberado não volta no mesmo elemento.
    const canvas = document.createElement("canvas");
    el.append(canvas);
    renderer.current = createVortexRenderer(canvas, colors(), () => draw(0));
    setSupported(!!renderer.current);
    return () => {
      renderer.current?.dispose();
      renderer.current = null;
      canvas.remove();
    };
  }, [draw]);

  // Mudar o tamanho apaga o canvas: redesenha na hora, mesmo sem laço.
  useLayoutEffect(() => {
    renderer.current?.resize(size, Math.min(1.25, Math.max(1, window.devicePixelRatio || 1)));
    draw(0);
  }, [size, draw]);

  useEffect(() => {
    renderer.current?.setColors(colors());
    draw(0);
  }, [accentKey, draw]);

  useLoop(host, (dt) => {
    state.current.wait += dt;
    if (state.current.wait < 15) return;
    draw(state.current.wait);
    state.current.wait = 0;
  });

  return (
    <span
      ref={host}
      className={"ps-vortex" + (supported ? "" : " off")}
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}
