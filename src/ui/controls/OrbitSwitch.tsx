import "./OrbitSwitch.css";

const ORBIT = "M5 15A22 10 0 0 1 49 15A22 10 0 0 1 5 15";

/** Interruptor em que a lua dá a volta no planeta e a órbita se fecha. */
export function OrbitSwitch({
  label,
  checked,
  onChange,
  hideLabel = false,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  hideLabel?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={hideLabel ? label : undefined}
      aria-checked={checked}
      className="orbit-switch"
      onClick={() => onChange(!checked)}
    >
      <i aria-hidden="true">
        <svg viewBox="0 0 54 30" fill="none">
          <path className="orbit-switch__ring" d={ORBIT} />
          <path className="orbit-switch__lit" pathLength="1" d={ORBIT} />
          <circle cx="27" cy="15" r="4.5" />
        </svg>
        <b />
      </i>
      {!hideLabel && label}
    </button>
  );
}
