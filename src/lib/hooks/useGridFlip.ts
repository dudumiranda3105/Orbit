import { useLayoutEffect, useRef } from "react";
import { canAnimate } from "../../ui";

interface Box {
  el: HTMLElement;
  /** posição na janela segundo o layout, sem transforms */
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
  /** deslocamento de uma animação em andamento */
  dx: number;
  dy: number;
  scale: number;
}

const OUT = "cubic-bezier(.16,1,.3,1)";

// Só leituras, para o navegador calcular o layout uma vez.
function measure(grid: HTMLElement, running: Map<HTMLElement, Animation>) {
  const origin = grid.getBoundingClientRect();
  const scroller = grid.closest(".app-window")?.getBoundingClientRect();
  const view = scroller ?? { top: 0, bottom: window.innerHeight };
  const boxes = new Map<string, Box>();
  for (const el of Array.from(grid.children) as HTMLElement[]) {
    const key = el.dataset.flipKey;
    if (key === undefined) continue;
    const x = origin.left + el.offsetLeft;
    const y = origin.top + el.offsetTop;
    const height = el.offsetHeight;
    let [scale, dx, dy] = [1, 0, 0];
    if (running.has(el)) {
      const matrix = getComputedStyle(el).transform?.match(/^matrix\((.+)\)$/);
      if (matrix) {
        const [a, , , , e, f] = matrix[1].split(",").map(Number);
        [scale, dx, dy] = [a, e, f];
      }
    }
    const visible = y < view.bottom && y + height > view.top;
    boxes.set(key, { el, x, y, width: el.offsetWidth, height, visible, dx, dy, scale });
  }
  return boxes;
}

function makeGhost(box: Box, layer: DOMRect) {
  const ghost = box.el.cloneNode(true) as HTMLElement;
  ghost.removeAttribute("data-flip-key");
  ghost.removeAttribute("id");
  ghost.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  ghost.classList.add("lib-ghost");
  ghost.querySelectorAll("img").forEach((img) => {
    img.loading = "eager";
    img.decoding = "sync";
  });
  Object.assign(ghost.style, {
    position: "absolute",
    left: box.x + box.dx - layer.left + "px",
    top: box.y + box.dy - layer.top + "px",
    width: box.width + "px",
    height: box.height + "px",
    margin: "0",
    contentVisibility: "visible",
    pointerEvents: "none",
  });
  return ghost;
}

/**
 * FLIP da grade: quem sai encolhe e some, quem fica desliza, quem entra sobe.
 * Os filhos da grade precisam de data-flip-key. `ghostRef` é uma camada vazia
 * antes da grade, onde ficam as cópias de quem saiu. `batch` é o tamanho do
 * lote renderizado: quando só ele cresce (Mostrar mais), nada anima.
 */
export function useGridFlip(keys: (string | number)[], layoutKey: string, batch: number) {
  const gridRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const signature = layoutKey + "|" + keys.join(",");
  const committed = useRef<{ signature: string; batch: number } | null>(null);
  const snapshot = useRef<Map<string, Box> | null>(null);
  const running = useRef(new Map<HTMLElement, Animation>());
  const ghosts = useRef(new Map<HTMLElement, Animation>());

  // Durante a renderização o DOM ainda mostra a lista anterior: é a hora de medir.
  const last = committed.current;
  if (last && last.signature !== signature && batch <= last.batch && gridRef.current && canAnimate())
    snapshot.current = measure(gridRef.current, running.current);

  useLayoutEffect(() => {
    const before = snapshot.current;
    snapshot.current = null;
    const last = committed.current;
    committed.current = { signature, batch };
    if (last?.signature === signature) return;
    const grid = gridRef.current;
    const grew = last !== null && batch > last.batch;
    if (!grid || grew || !canAnimate()) return;

    const after = measure(grid, running.current);
    const layer = ghostRef.current?.getBoundingClientRect();

    function track(el: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
      running.current.get(el)?.cancel();
      const animation = el.animate(frames, options);
      running.current.set(el, animation);
      animation.onfinish = animation.oncancel = () => {
        if (running.current.get(el) === animation) running.current.delete(el);
      };
    }

    if (before && layer) {
      for (const [key, box] of before) {
        if (after.has(key) || !box.visible) continue;
        const ghost = makeGhost(box, layer);
        ghostRef.current!.append(ghost);
        const animation = ghost.animate(
          [
            { opacity: 1, transform: "none" },
            { opacity: 0, transform: "translateY(14px) scale(.92)" },
          ],
          { duration: 240, easing: "ease-in", fill: "forwards" },
        );
        ghosts.current.set(ghost, animation);
        animation.onfinish = animation.oncancel = () => {
          ghost.remove();
          ghosts.current.delete(ghost);
        };
      }
    }

    const boxes = Array.from(after);
    const first = Math.max(0, boxes.findIndex(([, box]) => box.visible));
    boxes.forEach(([key, box], index) => {
      const old = before?.get(key);
      if (!old) {
        if (!box.visible) return;
        const stagger = Math.min(Math.max(0, index - first), 14) * 24;
        // o horizonte se acende depois que o card aparece (Cover.css)
        box.el.style.setProperty("--hc-delay", 260 + stagger + "ms");
        track(
          box.el,
          [
            { opacity: 0, transform: "translateY(26px) scale(.95)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 560, delay: 90 + stagger, easing: OUT, fill: "backwards" },
        );
        return;
      }
      const moved =
        Math.abs(old.x - box.x) > 1 ||
        Math.abs(old.y - box.y) > 1 ||
        Math.abs(old.width - box.width) > 1;
      if (!moved || !(old.visible || box.visible)) return;
      const scale = box.width ? (old.width * old.scale) / box.width : 1;
      track(
        box.el,
        [
          {
            transformOrigin: "0 0",
            transform: `translate(${old.x + old.dx - box.x}px, ${old.y + old.dy - box.y}px) scale(${scale})`,
          },
          { transformOrigin: "0 0", transform: "none" },
        ],
        { duration: 560, easing: OUT },
      );
    });
  });

  // Depois do efeito acima: no StrictMode a limpeza roda e ele anima de novo.
  useLayoutEffect(
    () => () => {
      running.current.forEach((animation) => animation.cancel());
      running.current.clear();
      ghosts.current.forEach((animation, ghost) => {
        animation.cancel();
        ghost.remove();
      });
      ghosts.current.clear();
      committed.current = null;
      snapshot.current = null;
    },
    [],
  );

  return { gridRef, ghostRef };
}
