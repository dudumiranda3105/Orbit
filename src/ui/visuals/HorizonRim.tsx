import type { CSSProperties, ReactNode } from "react";
import "./HorizonRim.css";

export interface HorizonRimProps {
  shape?: "circle" | "rounded";
  delay?: number;
  radius?: number;
  separator?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

export function HorizonRim({
  shape = "rounded",
  delay,
  radius,
  separator,
  className,
  style,
  children,
}: HorizonRimProps) {
  const customStyle: CSSProperties & Record<string, string | number | undefined> = {
    ...style,
  };
  if (delay !== undefined) {
    customStyle.animationDelay = `${delay}s`;
  }
  if (radius !== undefined) {
    customStyle["--rim-r"] = `${radius}px`;
  }
  if (separator !== undefined) {
    customStyle["--rim-sep"] = separator;
  }

  return (
    <div
      className={`horizon-rim ${shape}${className ? ` ${className}` : ""}`}
      style={customStyle}
    >
      <div className="horizon-rim-inner">{children}</div>
    </div>
  );
}
