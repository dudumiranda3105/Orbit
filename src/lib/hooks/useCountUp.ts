import { useLayoutEffect, useRef, type RefObject } from "react";
import { easeOut, prefersReducedMotion } from "../../ui/foundation/motion";
import { formatCount } from "../utils/format";

const DURATION = 950;

/** Escreve no elemento o número contando até `to`, a partir do valor anterior. */
export function useCountUp(ref: RefObject<HTMLElement | null>, to: number) {
  const current = useRef(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const write = (value: number) => {
      current.current = value;
      el.textContent = formatCount(Math.round(value));
    };
    if (prefersReducedMotion()) {
      write(to);
      return;
    }
    const from = current.current;
    const start = performance.now();
    let id = 0;
    const step = (now: number) => {
      const v = Math.max(0, Math.min(1, (now - start) / DURATION));
      write(from + (to - from) * easeOut(v));
      if (v < 1) id = requestAnimationFrame(step);
    };
    write(from);
    id = requestAnimationFrame(step);
    // Garante o valor final se a janela não estiver desenhando.
    const end = setTimeout(() => {
      cancelAnimationFrame(id);
      write(to);
    }, DURATION + 150);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(end);
    };
  }, [ref, to]);
}
