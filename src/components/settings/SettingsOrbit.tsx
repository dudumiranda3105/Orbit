import { useEffect, useState, type ComponentType, type KeyboardEvent } from "react";
import { orbitHeight, orbitPosition, orbitRadius } from "./settingsOrbitMath";
import "./SettingsOrbit.css";

export type OrbitSection<T extends string> = {
  id: T;
  label: string;
  Icon: ComponentType<{ size?: number }>;
};

/** As seções como luas num arco; uma luz corre até a escolhida. */
export function SettingsOrbit<T extends string>({
  sections,
  active,
  onChange,
}: {
  sections: readonly OrbitSection<T>[];
  active: T;
  onChange: (id: T) => void;
}) {
  const [height, setHeight] = useState(() => orbitHeight(window.innerHeight));
  useEffect(() => {
    const resize = () => setHeight(orbitHeight(window.innerHeight));
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  const count = sections.length;
  const current = sections.findIndex((s) => s.id === active);
  const radius = orbitRadius(height);
  const start = orbitPosition(-0.5, count, height);
  const end = orbitPosition(count - 0.5, count, height);
  const arc = `M${start.x} ${start.y}A${radius} ${radius} 0 0 1 ${end.x} ${end.y}`;
  const step = 100 / count;

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const move = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!move) return;
    e.preventDefault();
    const next = (current + move + count) % count;
    onChange(sections[next].id);
    e.currentTarget.querySelectorAll("button")[next]?.focus();
  }

  return (
    <nav
      className="so-nav"
      style={{ height }}
      aria-label="Seções de configurações"
      onKeyDown={onKeyDown}
    >
      <svg width="150" height={height} aria-hidden="true">
        <path className="so-arc" d={arc} />
        <path
          className="so-light"
          d={arc}
          pathLength={100}
          strokeDasharray={`${step} 200`}
          strokeDashoffset={-current * step}
        />
      </svg>
      {sections.map(({ id, label, Icon }, i) => {
        const { x, y } = orbitPosition(i, count, height);
        return (
          <button
            key={id}
            type="button"
            className="so-moon"
            aria-current={active === id ? "true" : undefined}
            style={{ transform: `translate(${x}px, ${y}px)` }}
            onClick={() => onChange(id)}
          >
            <span>
              <Icon size={22} />
            </span>
            {label}
          </button>
        );
      })}
    </nav>
  );
}
