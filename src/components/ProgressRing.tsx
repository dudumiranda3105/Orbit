export function ProgressRing({
  progress,
  w = 30,
  h = 14,
  sw = 2,
}: {
  progress: number;
  w?: number;
  h?: number;
  sw?: number;
}) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const full = clamped >= 1;
  const cx = w / 2;
  const cy = h / 2;
  const rx = cx - 2;
  const ry = cy - 2;
  const transform = `rotate(-14 ${cx} ${cy})`;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <ellipse
        cx={cx}
        cy={cy}
        rx={rx}
        ry={ry}
        transform={transform}
        fill="none"
        stroke="color-mix(in srgb, var(--ink) 16%, transparent)"
        strokeWidth={sw}
      />
      <ellipse
        cx={cx}
        cy={cy}
        rx={rx}
        ry={ry}
        transform={transform}
        fill="none"
        stroke={
          full
            ? "var(--accent-text)"
            : "color-mix(in srgb, var(--ink) 82%, transparent)"
        }
        strokeWidth={sw}
        strokeLinecap="round"
        strokeOpacity={clamped <= 0 ? 0 : 1}
        pathLength={100}
        strokeDasharray={`${clamped * 100} 100`}
      />
    </svg>
  );
}
