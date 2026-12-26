import type { InputHTMLAttributes, KeyboardEvent, ReactNode } from "react";
import { Eye, EyeSlash, WarningCircle } from "../../ui";

type InputProps = InputHTMLAttributes<HTMLInputElement> & { value: string };

export function Field({ label, icon, ...input }: InputProps & { label: string; icon?: ReactNode }) {
  return (
    <label className="auth-field">
      <span>{label}</span>
      <div className="auth-field-box">
        {icon}
        <input autoComplete="off" {...input} />
      </div>
    </label>
  );
}

/** O campo grande da pergunta da vez. */
export function BigInput(props: InputProps) {
  return (
    <div className="auth-big">
      <input autoFocus {...props} />
    </div>
  );
}

export function PasswordInput({ shown, onToggle, ...props }: InputProps & { shown: boolean; onToggle: () => void }) {
  return (
    <div className="auth-big">
      <input autoFocus {...props} type={shown ? "text" : "password"} />
      <button type="button" aria-label={shown ? "Ocultar senha" : "Mostrar senha"} onClick={onToggle}>
        {shown ? <EyeSlash size={22} /> : <Eye size={22} />}
      </button>
    </div>
  );
}

const ARROWS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** Setas de um radiogroup: marcam e focam o vizinho, dando a volta. */
export function arrowPick(e: KeyboardEvent<HTMLElement>, count: number, index: number, pick: (index: number) => void) {
  const way = ARROWS[e.key];
  if (!way) return;
  e.preventDefault();
  const next = (index + way + count) % count;
  pick(next);
  (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
}

export function ErrorLine({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="auth-error" role="alert">
      <WarningCircle size={18} />
      {message}
    </p>
  );
}
