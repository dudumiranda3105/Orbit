import { useSyncExternalStore } from "react";

// A cor de destaque é aplicada em `documentElement` (ver App.tsx).
const read = () => document.documentElement.style.getPropertyValue("--accent-text");

function subscribe(onChange: () => void) {
  if (typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["style"],
  });
  return () => observer.disconnect();
}

/** Muda quando a cor de destaque muda: quem desenha em canvas relê as cores. */
export const useAccentKey = () => useSyncExternalStore(subscribe, read);
