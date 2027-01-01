import type { ComponentProps } from "react";

export type CardProps = ComponentProps<"div"> & {
  as?: "div" | "section" | "aside";
};

export function Card({ as: Tag = "div", className, ...props }: CardProps) {
  return <Tag {...props} className={className ? "card " + className : "card"} />;
}
