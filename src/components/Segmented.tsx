import type { Choices } from "./Tabs";
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: Choices<T>) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button
          key={o.value}
          aria-pressed={o.value === value}
          className={o.value === value ? "on" : ""}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
