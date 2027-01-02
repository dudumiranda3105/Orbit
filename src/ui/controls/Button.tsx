import type { ComponentProps, CSSProperties } from "react";
import "./Button.css";

export type ButtonStyle = {
  variant?: "soft" | "accent" | "glass" | "danger" | "danger-solid";
  size?: "md" | "sm";
  iconOnly?: boolean;
  className?: string;
};

export type ButtonProps = ComponentProps<"button"> & ButtonStyle;

// Também serve para links com cara de botão.
export function buttonClass({
  variant = "soft",
  size = "md",
  iconOnly = false,
  className,
}: ButtonStyle = {}) {
  return [
    "btn",
    variant === "accent" ? "acc" : variant,
    size === "sm" && "sm",
    iconOnly && "icon-only",
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

type Point = [number, number];
// Em uma caixa de 100x44 esticada: sempre na borda, nunca atrás do texto.
const STARS: Point[] = [[5, 12], [23, 5], [51, 8], [77, 4], [95, 13], [94, 33], [71, 40], [45, 37], [21, 40], [6, 31]];
const CORNERS: Point[] = [[14, 8], [86, 8], [86, 36], [14, 36]];

/** Constelação decorativa do botão. Vai por último, depois do conteúdo. */
export function ButtonSky({ iconOnly = false }: { iconOnly?: boolean }) {
  const stars = iconOnly ? CORNERS : STARS;
  return (
    <span className="btn-sky" aria-hidden="true">
      <svg viewBox="0 0 100 44" preserveAspectRatio="none">
        {stars.map(([x, y], i) => {
          const [a, b] = stars[(i + 1) % stars.length];
          return (
            <path
              key={i}
              className="btn-line"
              style={{ "--i": i } as CSSProperties}
              d={`M${x} ${y}L${a} ${b}`}
            />
          );
        })}
        <path className="btn-stars" d={stars.map(([x, y]) => `M${x} ${y}h.01`).join("")} />
      </svg>
    </span>
  );
}

export function Button({
  variant,
  size,
  iconOnly,
  className,
  type = "button",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={buttonClass({ variant, size, iconOnly, className })}
    >
      {children}
      <ButtonSky iconOnly={iconOnly} />
    </button>
  );
}
