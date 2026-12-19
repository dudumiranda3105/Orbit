import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Trophy } from "@phosphor-icons/react";
import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AchievementView, Settings } from "./lib/api";
import { SourceIcon } from "./components/SourceIcon";
import { rarityLabel } from "./lib/format";
import "@fontsource/space-grotesk/600.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/onest/500.css";
import sound from "./assets/unlock.wav";
import "./toast.css";

export function Toast({ ach }: { ach: AchievementView }) {
  const [failed, setFailed] = useState(false);
  const rarity = rarityLabel(ach.globalPct, ach.origin);
  const icon =
    ach.icon && /^[A-Za-z]:/.test(ach.icon)
      ? convertFileSrc(ach.icon)
      : ach.icon;
  return (
    <article className="toast" role="status">
      <div className="badge">
        {icon && !failed ? (
          <img alt="" src={icon} onError={() => setFailed(true)} />
        ) : (
          <Trophy weight="duotone" size={38} />
        )}
      </div>
      <div className="copy">
        {ach.id !== -1 && <small>Conquista desbloqueada</small>}
        <b>{ach.name}</b>
        <div className="meta">
          {ach.origin && <SourceIcon kind={ach.origin} />}
          <span className="game">{ach.gameName}</span>
          {rarity.text && (
            <span className={rarity.rare ? "rare" : ""}>{rarity.text}</span>
          )}
        </div>
      </div>
    </article>
  );
}

type Notice = Pick<Settings, "accent" | "theme"> & {
  ach: AchievementView;
  sound: boolean;
};
const host = document.getElementById("toast");
if (host) {
  const root = createRoot(host);
  let index = 0;
  const show = ({ ach, accent, theme, sound: play }: Notice) => {
    host.style.setProperty("--accent", accent);
    host.dataset.theme =
      theme === "system"
        ? matchMedia("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark"
        : theme;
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
        gameId: 1,
        gameName: "Orbit",
        name: "Primeira órbita",
        description: "",
        apiName: "ORBIT",
        icon: null,
        iconGray: null,
        globalPct: 4.1,
        origin: "steam",
        unlockedAt: 1,
      },
    });
  }
}
