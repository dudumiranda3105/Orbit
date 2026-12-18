import type { ActivityDay } from "../lib/api";
export function Heatmap({ days }: { days: ActivityDay[] }) {
  return (
    <div
      className="heat"
      style={{
        gridTemplateColumns:
          "repeat(" + Math.max(1, Math.ceil(days.length / 7)) + ",1fr)",
      }}
    >
      {days.map((d) => (
        <i
          key={d.date}
          title={
            d.date + " · " + d.minutes + " min · " + d.unlocks + " conquistas"
          }
          style={
            d.level
              ? {
                  backgroundColor:
                    "color-mix(in srgb,var(--accent) " +
                    d.level * 25 +
                    "%,var(--line))",
                }
              : {}
          }
        />
      ))}
    </div>
  );
}
