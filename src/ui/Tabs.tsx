import type { ReactNode } from "react";
export interface Choices<T extends string> {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
}
export function Tabs<T extends string>({
  options,
  value,
  onChange,
}: Choices<T>) {
  return (
    <div className="tabs">
      {options.map((o) => (
        <button
          key={o.value}
          aria-pressed={o.value === value}
          className={"tab" + (o.value === value ? " on" : "")}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
