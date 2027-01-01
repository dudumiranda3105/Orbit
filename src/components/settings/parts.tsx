import type { ReactNode } from "react";
import { Check } from "../../ui";
import "./settings.css";

export type SectionId =
  | "aparencia"
  | "contas"
  | "pastas"
  | "notificacoes"
  | "discord"
  | "dados"
  | "sobre"
  | "dev";

/** Todas ficam montadas, para não perder rascunhos; só a escolhida aparece. */
export function Section({
  id,
  active,
  title,
  intro,
  children,
}: {
  id: SectionId;
  active: SectionId;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <section id={"so-" + id} className="so-sec" hidden={active !== id}>
      <h2 tabIndex={-1}>{title}</h2>
      {intro && <p className="so-intro">{intro}</p>}
      {children}
    </section>
  );
}

export function Row({
  title,
  desc,
  icon,
  className,
  children,
  below,
}: {
  title: ReactNode;
  desc?: ReactNode;
  icon?: ReactNode;
  className?: string;
  children?: ReactNode;
  /** Ocupa a linha inteira embaixo do texto (QR, erros, campos). */
  below?: ReactNode;
}) {
  return (
    <div className={"so-row" + (className ? " " + className : "")}>
      {icon && <span className="so-row-icon">{icon}</span>}
      <div className="so-row-text">
        <b>{title}</b>
        {desc && <p>{desc}</p>}
      </div>
      {children && <div className="so-row-ctl">{children}</div>}
      {below && <div className="so-row-below">{below}</div>}
    </div>
  );
}

export function Ok({ children }: { children: ReactNode }) {
  return (
    <span className="so-ok">
      <Check size={15} weight="bold" />
      {children}
    </span>
  );
}
