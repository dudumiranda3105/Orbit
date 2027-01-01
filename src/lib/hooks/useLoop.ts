import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "../../ui/foundation/motion";

/** Falso com movimento reduzido ou sem como saber se algo está na tela (jsdom). */
export const canLoop = () =>
  !prefersReducedMotion() && typeof IntersectionObserver !== "undefined";

/**
 * Chama `frame(dt, agora)` a cada quadro, só com o elemento na tela e a janela visível.
 * Com movimento reduzido não roda: quem usa desenha no próprio render.
 */
export function useLoop(ref: RefObject<Element | null>, frame: (dt: number, now: number) => void) {
  const latest = useRef(frame);
  useLayoutEffect(() => {
    latest.current = frame;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el || !canLoop()) return;
    let id = 0;
    let last = 0;
    let running = false;
    let seen = false;
    const tick = (now: number) => {
      latest.current(last ? Math.min(50, now - last) : 0, now);
      last = now;
      id = requestAnimationFrame(tick);
    };
    const run = (on: boolean) => {
      if (on === running) return;
      running = on;
      last = 0;
      if (on) id = requestAnimationFrame(tick);
      else cancelAnimationFrame(id);
    };
    const sync = () => run(seen && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      sync();
    });
    observer.observe(el);
    document.addEventListener("visibilitychange", sync);
    return () => {
      run(false);
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [ref]);
}
