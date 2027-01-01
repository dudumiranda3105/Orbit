/** Escolhe como o ícone do jogo aparece no centro do "Seu sistema". */
import { useEffect, useState } from "react";
import { media } from "../../lib/utils/media";

/**
 * `full` preenche o círculo; `own` tem forma própria e flutua sobre o próprio brilho;
 * `cap` é a capa, para quem não tem um ícone que preste.
 */
export type GameIcon = { kind: "full" | "own"; src: string } | { kind: "cap" };

/** Ícone menor que isto fica borrado no centro. */
const MIN_SIZE = 128;
/** Só depois disto a capa aparece no lugar de um ícone que ainda carrega. */
const SLOW_MS = 250;
const CAP: GameIcon = { kind: "cap" };

const known = new Map<string, GameIcon>();
const loading = new Map<string, Promise<GameIcon>>();

/** Os quatro cantos opacos: a imagem é um quadrado cheio. */
function shapeOf(image: HTMLImageElement): "full" | "own" {
  const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!g) return "own";
  const right = image.naturalWidth - 1;
  const bottom = image.naturalHeight - 1;
  try {
    [
      [0, 0],
      [right, 0],
      [0, bottom],
      [right, bottom],
    ].forEach(([x, y], i) => g.drawImage(image, x, y, 1, 1, i, 0, 1, 1));
    const { data } = g.getImageData(0, 0, 4, 1);
    return [3, 7, 11, 15].every((alpha) => data[alpha] === 255) ? "full" : "own";
  } catch {
    // Servidor sem CORS: não dá para ler os cantos.
    return "own";
  }
}

/** Carrega e mede o ícone uma vez por endereço. Um erro não é lembrado: pode ser a rede. */
export function loadGameIcon(src: string): Promise<GameIcon> {
  const done = known.get(src);
  if (done) return Promise.resolve(done);
  let pending = loading.get(src);
  if (!pending) {
    pending = new Promise<GameIcon>((resolve) => {
      const image = new Image();
      const finish = (icon: GameIcon, remember: boolean) => {
        if (remember) known.set(src, icon);
        loading.delete(src);
        resolve(icon);
      };
      image.crossOrigin = "anonymous";
      image.onload = () =>
        finish(image.naturalWidth < MIN_SIZE ? CAP : { kind: shapeOf(image), src }, true);
      image.onerror = () => finish(CAP, false);
      image.src = src;
    });
    loading.set(src, pending);
  }
  return pending;
}

/** `null` enquanto o ícone ainda carrega e não vale a pena mostrar a capa. */
export function useGameIcon(icon?: string | null): GameIcon | null {
  const src = media(icon);
  const [loaded, setLoaded] = useState<{ src: string; icon: GameIcon } | null>(null);

  useEffect(() => {
    if (!src || known.has(src)) return;
    let alive = true;
    const slow = window.setTimeout(() => setLoaded({ src, icon: CAP }), SLOW_MS);
    void loadGameIcon(src).then((result) => {
      window.clearTimeout(slow);
      if (alive) setLoaded({ src, icon: result });
    });
    return () => {
      alive = false;
      window.clearTimeout(slow);
    };
  }, [src]);

  if (!src) return CAP;
  return known.get(src) ?? (loaded?.src === src ? loaded.icon : null);
}
