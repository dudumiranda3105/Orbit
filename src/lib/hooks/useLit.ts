import { useEffect, type RefObject } from "react";

/**
 * Marca com `data-lit` cada `[data-reveal]` quando chega à tela. É um atributo, e não uma
 * classe, para o React não apagar a marca ao mudar o `className`.
 */
export function useLit(root: RefObject<HTMLElement | null>, ...deps: unknown[]) {
  useEffect(() => {
    const items = root.current?.querySelectorAll<HTMLElement>("[data-reveal]:not([data-lit])");
    if (!items?.length) return;
    if (typeof IntersectionObserver === "undefined") {
      items.forEach((el) => el.setAttribute("data-lit", ""));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.setAttribute("data-lit", "");
          observer.unobserve(entry.target);
        }),
      { rootMargin: "0px 0px -14% 0px" },
    );
    items.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, deps);
}
