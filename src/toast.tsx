import { createRoot } from "react-dom/client";
import { useState, type CSSProperties } from "react";
import { Trophy } from "./ui/icons/OrbitActionIcons";
import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AchievementView, Settings } from "./lib/services/api";
import { applyAccentVars } from "./ui/foundation/accent";
import { formatPct } from "./lib/utils/format";
import { CARD_H, CARD_W, GROUND_PATH, cometPath, linePath, toastSky } from "./toastSky";
import "@fontsource/space-grotesk/600.css";
import "@fontsource/onest/400.css";
import sound from "./assets/unlock.wav";
import "./toast.css";

export type ToastAchievement = AchievementView;

// estrela de quatro pontas em uma caixa de raio 1
const STAR = "M0-1L.13-.13L1 0L.13.13L0 1L-.13.13L-1 0L-.13-.13Z";

// caminho do disco vira URL do protocolo de arquivos do Tauri
const source = (path: string | null | undefined) =>
  path && /^[A-Za-z]:/.test(path) ? convertFileSrc(path) : path;

export function Toast({ ach, hero }: { ach: AchievementView; hero?: string | null }) {
  const [iconFailed, setIconFailed] = useState(false);
  const [heroFailed, setHeroFailed] = useState(false);
  const grouped = ach.id === -1;
  const icon = source(ach.icon);
  const art = source(hero);
  const total = !grouped && ach.gameTotal && ach.gameTotal > 0 ? ach.gameTotal : 0;
  const unlocked = Math.min(total, Math.max(0, ach.gameUnlocked ?? 0));
  const remaining = total - unlocked;
  const full = total > 0 && remaining === 0;
  const { stars, lit } = toastSky(unlocked, total);
  const newest = stars[lit - 1];
  const rest = full ? "órbita fechada" : remaining === 1 ? "falta 1" : `faltam ${remaining}`;

  return (
    <article className={"toast" + (full ? " full" : "")} role="status">
      {art && !heroFailed && (
        <img className="toast-art" alt="" src={art} onError={() => setHeroFailed(true)} />
      )}
      <svg className="toast-sky" width={CARD_W} height={CARD_H} aria-hidden="true">
        <path className="toast-ground" d={GROUND_PATH} />
        {newest && (
          <>
            <path className="toast-ahead" d={linePath(stars.slice(lit - 1))} />
            <path className="toast-lit" d={linePath(stars.slice(0, lit))} pathLength={1} />
          </>
        )}
        {stars.map(([x, y], i) => (
          <circle
            key={i}
            className={i < lit - 1 ? "on" : i === lit - 1 ? "new" : undefined}
            cx={x}
            cy={y}
            r={i < lit ? 2.1 : 1.5}
            style={{ "--i": i / lit } as CSSProperties}
          />
        ))}
        {newest && (
          <g transform={`translate(${newest[0]} ${newest[1]})`}>
            <path className="toast-flash" d={STAR} />
          </g>
        )}
      </svg>
      {newest && (
        <i
          className="toast-comet"
          aria-hidden="true"
          style={{ "--path": cometPath(newest) } as CSSProperties}
        />
      )}
      <span className="toast-icon">
        <svg className="toast-halo" viewBox="-1 -1 2 2" aria-hidden="true">
          <path d={STAR} />
        </svg>
        {icon && !iconFailed ? (
          <img alt="" src={icon} onError={() => setIconFailed(true)} />
        ) : (
          <span className="toast-noicon">
            <Trophy weight="duotone" size={28} />
          </span>
        )}
      </span>
      <div className="toast-copy">
        <b>{ach.name}</b>
        <span>{ach.gameName}</span>
      </div>
      {total > 0 && (
        <p className="toast-foot">
          <span>
            {unlocked} de {total}, {rest}
          </span>
          {ach.globalPct !== null && (
            <span>{formatPct(ach.globalPct)} dos jogadores</span>
          )}
        </p>
      )}
    </article>
  );
}

type Notice = Pick<Settings, "accent"> & {
  ach: ToastAchievement;
  sound: boolean;
  hero?: string | null;
};
const host = document.getElementById("toast");
if (host) {
  const root = createRoot(host);
  let index = 0;
  const show = ({ ach, accent, sound: play, hero }: Notice) => {
    applyAccentVars(host, accent);
    root.render(<Toast key={++index} ach={ach} hero={hero} />);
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
