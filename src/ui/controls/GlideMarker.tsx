import { useEffect, useLayoutEffect, useRef } from "react";
import { canAnimate } from "../foundation/motion";
import "./GlideMarker.css";

interface Rect {
  left: number;
  width: number;
  top?: number;
  height?: number;
}

const px = (rect: Rect): Keyframe =>
  Object.fromEntries(Object.entries(rect).map(([key, value]) => [key, value + "px"]));

/** Na mesma linha o marcador estica até alcançar o destino; entre linhas só desliza. */
export function glideFrames(from: Rect, to: Rect): Keyframe[] {
  if (from.top !== to.top) return [px(from), px(to)];
  const left = Math.min(from.left, to.left);
  const right = Math.max(from.left + from.width, to.left + to.width);
  return [px(from), { ...px(to), left: left + "px", width: right - left + "px", offset: 0.38 }, px(to)];
}

function place(marker: HTMLElement, line: boolean, animate: boolean) {
  const target = marker.parentElement?.querySelector<HTMLElement>(
    ':scope > [aria-pressed="true"], :scope > [aria-checked="true"]',
  );
  marker.style.opacity = target ? "" : "0";
  if (!target) return;
  const to: Rect = line
    ? { left: target.offsetLeft - 8, width: target.offsetWidth + 16 }
    : {
        left: target.offsetLeft,
        width: target.offsetWidth,
        top: target.offsetTop,
        height: target.offsetHeight,
      };
  // lido antes de mudar o estilo: no meio de um deslize, parte de onde está
  const style = getComputedStyle(marker);
  const from = Object.fromEntries(
    Object.keys(to).map((key) => [key, parseFloat(style[key as keyof Rect & "left"]) || 0]),
  ) as unknown as Rect;
  Object.assign(marker.style, px(to));
  marker.getAnimations?.().forEach((a) => a.cancel());
  if (animate && from.width && canAnimate())
    marker.animate(glideFrames(from, to), { duration: 460, easing: "cubic-bezier(.3,.7,.2,1)" });
}

/** Marcador sobre o irmão com aria-pressed ou aria-checked "true". `active` diz quando mudou. */
export function GlideMarker({
  active,
  line = false,
  variant = line ? "line" : "soft",
}: {
  active: unknown;
  line?: boolean;
  variant?: "line" | "soft" | "solid";
}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (ref.current) place(ref.current, line, true);
  }, [active, line]);
  useEffect(() => {
    const marker = ref.current;
    if (!marker) return;
    let alive = true;
    const snap = () => alive && place(marker, line, false);
    let width = marker.parentElement?.offsetWidth;
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            // o primeiro aviso do observador não pode cortar um deslize
            if (marker.parentElement?.offsetWidth === width) return;
            width = marker.parentElement?.offsetWidth;
            snap();
          });
    if (marker.parentElement) observer?.observe(marker.parentElement);
    void document.fonts?.ready.then(snap);
    return () => {
      alive = false;
      observer?.disconnect();
    };
  }, [line]);
  return <i ref={ref} className={"glide glide--" + variant} aria-hidden="true" />;
}
