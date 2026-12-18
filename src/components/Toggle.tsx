export function Toggle({
  label,
  checked,
  onChange,
  hideLabel = false,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hideLabel?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={hideLabel ? label : undefined}
      aria-checked={checked}
      className="switch"
      onClick={() => onChange(!checked)}
    >
      <span className={"tog" + (checked ? " on" : "")} />
      {!hideLabel && label}
    </button>
  );
}
