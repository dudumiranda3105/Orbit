import { useEffect, useRef, useState, type ReactNode } from "react";
import { canAnimate } from "../foundation/motion";
import { X } from "../icons/OrbitActionIcons";
import "./SkyDialog.css";

/** Ocupado não fecha; a saída (240 ms) termina antes do `onClose`. */
const LEAVE = 240;

const rnd = (i: number) => {
  const v = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
};

const STARS = Array.from({ length: 130 }, (_, i) => (
  <circle
    key={i}
    cx={rnd(i) * 1280}
    cy={rnd(i + 200) * 800}
    r={0.4 + rnd(i + 400) * 1.1}
    opacity={0.1 + rnd(i + 600) * 0.5}
  />
));

export interface SkyDialogProps {
  labelledBy: string;
  busy?: boolean;
  /** Faixa central, para confirmações. Sem o X. */
  small?: boolean;
  onClose: () => void;
  className?: string;
  /** Como função, recebe o fechar com a animação de saída (botão Cancelar). */
  children: ReactNode | ((close: () => void) => ReactNode);
}

export function SkyDialog({
  labelledBy,
  busy = false,
  small = false,
  onClose,
  className,
  children,
}: SkyDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // lido na primeira renderização: depois o foco já pode estar dentro do diálogo
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const [leaving, setLeaving] = useState(false);
  const timer = useRef(0);
  const pressedOutside = useRef(true);
  // já avisamos o dono: o `close` nativo que vier depois não avisa de novo
  const asked = useRef(false);

  function show(d: HTMLDialogElement) {
    if (d.showModal) d.showModal();
    else d.open = true;
  }

  useEffect(() => {
    const d = ref.current!;
    show(d);
    d.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      clearTimeout(timer.current);
      timer.current = 0;
      d.close?.();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  // botão desativado ou removido leva o foco para o body, e de lá o Esc escapa do React
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) return;
    asked.current = false;
    const at = document.activeElement;
    if (!leaving && (!at || at === document.body || (d.contains(at) && at.matches(":disabled"))))
      d.focus({ preventScroll: true });
  });

  function done() {
    asked.current = true;
    onClose();
  }

  function close() {
    if (busy || timer.current) return;
    if (!canAnimate()) return done();
    setLeaving(true);
    timer.current = window.setTimeout(() => {
      timer.current = 0;
      setLeaving(false);
      done();
    }, LEAVE);
  }

  return (
    <dialog
      ref={ref}
      className={["sky", small && "sky-small", leaving && "sky-out", className].filter(Boolean).join(" ")}
      aria-labelledby={labelledBy}
      inert={leaving}
      tabIndex={-1}
      // o navegador pode fechar sozinho, sem passar pela nossa saída
      onClose={(e) => {
        const d = ref.current!;
        // aberto de novo: é o `close` atrasado do ciclo do StrictMode
        if (e.target !== d || d.open || timer.current) return;
        if (busy) show(d);
        else if (!asked.current) done();
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      // no keydown: o segundo Esc seguido fecha o <dialog> mesmo com o cancel recusado
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        close();
      }}
      onPointerDown={(e) => {
        pressedOutside.current = e.target === ref.current;
      }}
      onClick={(e) => {
        if (e.target === ref.current && pressedOutside.current) close();
      }}
    >
      <svg className="sky-stars" viewBox="0 0 1280 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        {STARS}
      </svg>
      {!small && (
        <>
          <div className="sky-drag" data-tauri-drag-region />
          <button type="button" className="sky-x" aria-label="Fechar" disabled={busy} onClick={close}>
            <X size={20} />
          </button>
        </>
      )}
      {typeof children === "function" ? children(close) : children}
    </dialog>
  );
}
