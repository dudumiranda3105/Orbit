import { useLayoutEffect, useRef } from "react";
import { formatCount } from "../../lib/utils/format";
import { tween } from "../../ui";

/** Contagem que anda até o número novo. Sem aria-live: não repete anúncio. */
export function LibraryCount({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  useLayoutEffect(() => {
    const from = shown.current;
    const write = (n: number) => {
      shown.current = n;
      if (ref.current) ref.current.textContent = `${formatCount(n)} ${n === 1 ? "jogo" : "jogos"}`;
    };
    write(from);
    return tween(420, (e) => write(Math.round(from + (value - from) * e)));
  }, [value]);
  return <span className="lib-count" ref={ref} />;
}
