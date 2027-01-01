import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { canLoop, useLoop } from "../../lib/hooks/useLoop";
import { useAccentKey } from "../../lib/hooks/useAccentKey";
import {
  BIG_HOLE_ASPECT,
  createBigHoleRenderer,
  type BigHoleColors,
  type BigHoleRenderer,
} from "../../ui/webgl/bigHoleGl";
import { cssRgb } from "../../ui/webgl/blackHoleGl";
import "./BigHole.css";

/** Como a seção em volta conversa com o buraco, sem renderizar. */
export interface BigApi {
  /** Clarão de 0 a 1 (ou mais). */
  flash(strength?: number): void;
  /** Velocidade extra do disco. */
  spin: number;
  /** Inclinação pedida pelo mouse. */
  tx: number;
  ty: number;
}

export const createBigApi = (): BigApi => ({ flash: () => {}, spin: 0, tx: 0, ty: 0 });

/** O canvas mede 8 unidades de raio do horizonte para uma sombra de 2,4. */
const RADIUS_PER_SHADOW = 8 / 2.4;

const colors = (): BigHoleColors => {
  const root = document.documentElement;
  return {
    col: cssRgb(getComputedStyle(root).getPropertyValue("--accent-text")),
    hot: [1, 1, 1],
  };
};

/** Um buraco negro grande, centrado no ponto onde é posto. `shadow` é o raio da sombra em px. */
export function BigHole({
  shadow,
  inc,
  roll,
  outer = 5,
  hollow = false,
  api,
}: {
  shadow: number;
  inc: number;
  roll: number;
  outer?: number;
  hollow?: boolean;
  api: RefObject<BigApi>;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const renderer = useRef<BigHoleRenderer | null>(null);
  const [supported, setSupported] = useState(true);
  const accentKey = useAccentKey();
  const radius = Math.round(shadow * RADIUS_PER_SHADOW);
  const state = useRef({ t: 3, flash: 0, speed: 1, mx: 0, my: 0, last: 0 });

  const draw = useCallback(
    (dt: number) => {
      const s = state.current;
      const want = api.current;
      const k = 1 - Math.exp(-dt / 260);
      s.flash *= Math.exp(-dt / 420);
      s.speed += (1 + s.flash * 3.5 + Math.min(9, Math.abs(want.spin)) - s.speed) * k;
      s.t += (dt / 1000) * s.speed;
      s.mx += (want.tx - s.mx) * k;
      s.my += (want.ty - s.my) * k;
      renderer.current?.draw({
        t: s.t,
        inc: inc + Math.sin(s.t * 0.22) * 0.03 + s.my * 0.12,
        yaw: s.mx * 0.5,
        flash: s.flash,
      });
    },
    [api, inc],
  );
  const redraw = useRef(draw);
  useLayoutEffect(() => {
    redraw.current = draw;
  });

  useLayoutEffect(() => {
    api.current.flash = (strength = 1) => {
      // Sem laço o clarão não decai: o buraco ficaria aceso.
      if (!canLoop()) return;
      state.current.flash = Math.max(state.current.flash, strength);
    };
  }, [api]);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    // Canvas novo a cada montagem: o contexto liberado não volta no mesmo elemento.
    const canvas = document.createElement("canvas");
    el.append(canvas);
    renderer.current = createBigHoleRenderer(canvas, colors(), { roll, outer, hollow }, () =>
      redraw.current(0),
    );
    setSupported(!!renderer.current);
    return () => {
      renderer.current?.dispose();
      renderer.current = null;
      canvas.remove();
    };
  }, [roll, outer, hollow]);

  // Mudar o tamanho apaga o canvas: redesenha na hora, mesmo sem laço.
  useLayoutEffect(() => {
    const dpr = Math.min(1.25, Math.max(1, (window.devicePixelRatio || 1) * 1.25));
    renderer.current?.resize(radius, dpr);
    redraw.current(0);
  }, [radius, roll, outer, hollow]);

  useEffect(() => {
    renderer.current?.setColors(colors());
    redraw.current(0);
  }, [accentKey]);

  useLoop(host, (_, now) => {
    const s = state.current;
    const want = api.current;
    // 30 quadros por segundo em repouso; o dobro quando algo está mudando.
    const busy = s.flash > 0.02 || Math.abs(want.spin) > 0.3 || Math.abs(want.tx - s.mx) > 0.01;
    if (s.last && now - s.last < (busy ? 15 : 31)) return;
    draw(s.last ? Math.min(60, now - s.last) : 16);
    s.last = now;
  });

  return (
    <span
      ref={host}
      className={"bh" + (supported ? "" : " off") + (hollow ? " hollow" : "")}
      style={
        {
          width: radius * 2,
          height: radius * 2 * BIG_HOLE_ASPECT,
          "--shadow": shadow + "px",
        } as CSSProperties
      }
      aria-hidden="true"
    />
  );
}
