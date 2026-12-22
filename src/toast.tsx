import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Trophy } from "./components/OrbitActionIcons";
import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AchievementView, Settings } from "./lib/api";
import { HorizonRim } from "./components/HorizonRim";
import { applyAccentVars } from "./lib/accent";
import { formatPct } from "./lib/format";
import "@fontsource/space-grotesk/600.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/onest/400.css";
import "@fontsource/onest/500.css";
import sound from "./assets/unlock.wav";
import "./toast.css";

export type ToastAchievement = AchievementView;

const MAX_BAR_TICKS = 60;

export function Toast({ ach }: { ach: AchievementView }) {
  const [failed, setFailed] = useState(false);
  const grouped = ach.id === -1;
  const icon =
    ach.icon && /^[A-Za-z]:/.test(ach.icon)
      ? convertFileSrc(ach.icon)
      : ach.icon;
  const showRarity = !grouped && ach.globalPct !== null && ach.origin !== "emu";

  const total = !grouped && ach.gameTotal && ach.gameTotal > 0 ? ach.gameTotal : 0;
  const unlocked =
    total > 0 ? Math.min(total, Math.max(0, ach.gameUnlocked ?? 0)) : 0;
  const remaining = Math.max(0, total - unlocked);
  const tickCount = Math.min(total, MAX_BAR_TICKS);
  const filledTicks =
    total <= MAX_BAR_TICKS
      ? unlocked
      : unlocked <= 0
        ? 0
        : unlocked >= total
          ? MAX_BAR_TICKS
          : Math.min(
              MAX_BAR_TICKS - 1,
              Math.max(1, Math.round((unlocked / total) * MAX_BAR_TICKS)),
            );

  return (
    <article className="toast" role="status">
      <div className="top">
        <HorizonRim
          shape="rounded"
          radius={16}
          separator="var(--surface)"
          className="ic"
        >
          {icon && !failed ? (
            <img alt="" src={icon} onError={() => setFailed(true)} />
          ) : (
            <Trophy weight="duotone" size={32} />
          )}
        </HorizonRim>
        <div className="copy">
          {!grouped && <p className="lbl">Conquista desbloqueada</p>}
          <b>{ach.name}</b>
          <small>{ach.gameName}</small>
        </div>
        {showRarity && ach.globalPct !== null && (
          <div className="rar">
            <div className="num">{formatPct(ach.globalPct)}</div>
            <small>dos jogadores</small>
          </div>
        )}
      </div>
      {total > 0 && (
        <>
          <div className="bar" aria-hidden="true">
            {Array.from({ length: tickCount }, (_, i) => {
              const cls =
                i < filledTicks - 1
                  ? "on"
                  : i === filledTicks - 1
                    ? "new"
                    : undefined;
              return <i key={i} className={cls} />;
            })}
          </div>
          <div className="cap">
            <span>
              {unlocked} de {total} neste jogo
            </span>
            {remaining === 0 ? (
              <span className="done">Órbita fechada</span>
            ) : (
              <span>
                {remaining === 1 ? "falta 1" : `faltam ${remaining}`}
              </span>
            )}
          </div>
        </>
      )}
    </article>
  );
}

type Notice = Pick<Settings, "accent" | "theme"> & {
  ach: ToastAchievement;
  sound: boolean;
};
const host = document.getElementById("toast");
if (host) {
  const root = createRoot(host);
  let index = 0;
  const show = ({ ach, accent, theme, sound: play }: Notice) => {
    const resolvedTheme: "light" | "dark" =
      theme === "system"
        ? matchMedia("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark"
        : theme;
    host.dataset.theme = resolvedTheme;
    applyAccentVars(host, accent, resolvedTheme);
    root.render(<Toast key={++index} ach={ach} />);
    if (play) void new Audio(sound).play().catch(() => {});
  };
  if (isTauri()) {
    void listen("toast-sound", () => {
      void new Audio(sound).play().catch(() => {});
    });
    void listen<Notice>("toast-show", ({ payload }) => show(payload));
  } else if (import.meta.env.DEV) {
    show({
      accent: "#7b5cd6",
      theme: "dark",
      sound: false,
      ach: {
        id: 1,
        gameId: 526870,
        gameName: "Satisfactory",
        name: "Efficient pioneering",
        description: "",
        apiName: "EFFICIENT_PIONEERING",
        icon: null,
        iconGray: null,
        globalPct: 9.7,
        origin: "steam",
        unlockedAt: 1,
        gameUnlocked: 27,
        gameTotal: 44,
      },
    });
  }
}
