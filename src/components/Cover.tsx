import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowSquareOut,
  Check,
  DotsThree,
  DownloadSimple,
  Eye,
  EyeSlash,
  FolderOpen,
  ImageSquare,
  Play,
} from "./OrbitActionIcons";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  type GameCard,
  launchGame,
  openGameFolder,
  pickImage,
  updateGame,
} from "../lib/api";
import { formatHours } from "../lib/format";
import { media } from "../lib/media";
import { ProgressRing } from "./ProgressRing";
import { HorizonRim } from "./HorizonRim";
import { SharedByAvatars } from "./SharedByAvatars";

function extractSteamAppId(g: GameCard): number | null {
  if (g.steamAppid) return g.steamAppid;
  if (g.cover) {
    const match = g.cover.match(/\/apps\/(\d+)\//);
    if (match) return Number(match[1]);
  }
  return null;
}

export function coverCandidates(g: GameCard): string[] {
  const list: string[] = [];
  if (g.cover) list.push(g.cover);
  const appid = extractSteamAppId(g);
  if (appid) {
    list.push(
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/library_600x900.jpg`,
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/library_capsule.jpg`,
      `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`,
      `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`,
    );
  }
  return Array.from(new Set(list));
}

function CoverInner({
  game: g,
  onChange,
  onSelectOwner,
}: {
  game: GameCard;
  onChange?: () => void;
  onSelectOwner?: (steamId: string) => void;
}) {
  const candidates = useMemo(() => coverCandidates(g), [g]);
  const [tryIndex, setTryIndex] = useState(0);
  const [prevKey, setPrevKey] = useState(g.cover ?? "");
  const [error, setError] = useState("");
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  if ((g.cover ?? "") !== prevKey) {
    setPrevKey(g.cover ?? "");
    setTryIndex(0);
  }

  useEffect(() => {
    if (!menuPos) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuPos(null);
    }
    function onClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuPos(null);
      }
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [menuPos]);

  const currentSrc = candidates[tryIndex];
  const empty = !currentSrc;
  const steamAppId = extractSteamAppId(g);
  const platinum = g.total > 0 && (g.complete || g.unlocked >= g.total);
  const pct = g.total > 0 ? Math.min(100, Math.round((g.unlocked / g.total) * 100)) : 0;
  const isUninstalledSteam = !g.installed && g.sources.some((s) => s === "steam" || s === "steam_family");

  async function choose() {
    try {
      const cover = await pickImage("cover", g.id);
      if (cover) {
        await updateGame(g.id, { cover });
        onChange?.();
      }
    } catch (e) {
      setError(String(e));
    }
  }

  async function runAction(fn: () => Promise<unknown>, refresh = false) {
    setMenuPos(null);
    setError("");
    try {
      await fn();
      if (refresh) onChange?.();
    } catch (e) {
      setError(String(e));
    }
  }

  const art = (
    <div className={"art" + (empty ? " empty" : "")}>
      {empty ? (
        <button className="choose" onClick={choose}>
          <ImageSquare size={32} />
          Sem capa, escolher imagem
        </button>
      ) : (
        <Link
          to={"/jogo/" + g.id}
          aria-label={"Abrir " + g.name}
          className="cover-link"
        >
          <img
            loading="lazy"
            decoding="async"
            src={media(currentSrc)}
            alt=""
            onError={() => setTryIndex((i) => i + 1)}
          />
        </Link>
      )}

      {g.finished && (
        <div className="cover-top-left">
          <span
            className="cover-pill cover-finished"
            title="Finalizado"
            aria-label="Finalizado"
          >
            <Check size={12} weight="bold" />
          </span>
        </div>
      )}

      {isUninstalledSteam && (
        <div className="cover-bottom-bar">
          <span className="cover-pill cover-uninstalled-tag">
            Não instalado
          </span>
        </div>
      )}

      {g.sharedBy && g.sharedBy.length > 0 && (
        <div className="cover-shared-pill">
          <SharedByAvatars
            owners={g.sharedBy}
            className="cover-shared"
            showCopyBadge
            maxVisible={2}
            onSelect={onSelectOwner}
          />
        </div>
      )}

      <div className="cover-overlay">
        {g.installed ? (
          <button
            type="button"
            className="cover-play-btn"
            aria-label={`Jogar ${g.name}`}
            title={`Jogar ${g.name}`}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void runAction(() => launchGame(g.id));
            }}
          >
            <Play size={14} weight="fill" />
            <span>Jogar</span>
          </button>
        ) : steamAppId ? (
          <button
            type="button"
            className="cover-play-btn install"
            aria-label={`Instalar ${g.name}`}
            title={`Instalar ${g.name} na Steam`}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void runAction(() => openUrl(`steam://install/${steamAppId}`));
            }}
          >
            <DownloadSimple size={14} weight="bold" />
            <span>Instalar</span>
          </button>
        ) : (
          <span />
        )}

        <button
          type="button"
          className="cover-more-btn"
          aria-label={`Opções de ${g.name}`}
          title="Mais opções"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            setMenuPos({ x: rect.left, y: rect.bottom + 6 });
          }}
        >
          <DotsThree size={18} weight="bold" />
        </button>
      </div>
    </div>
  );

  return (
    <article
      className={"c cover-cinematic" + (isUninstalledSteam ? " uninstalled" : "")}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuPos({ x: e.clientX, y: e.clientY });
      }}
    >
      {platinum ? (
        <HorizonRim
          shape="rounded"
          radius={14}
          className="cover-rim"
          separator="transparent"
        >
          {art}
        </HorizonRim>
      ) : (
        art
      )}
      <div className="cover-info">
        <Link className="t" to={"/jogo/" + g.id} title={g.name}>
          {g.name}
        </Link>
        {g.total > 0 && (
          <div className={"cover-bar" + (platinum ? " full" : "")} aria-hidden="true">
            <b style={{ width: `${pct}%` }} />
          </div>
        )}
        <div className="meta">
          {g.total > 0 ? (
            <>
              <ProgressRing progress={g.unlocked / g.total} />
              {platinum ? (
                <span className="full">Órbita fechada</span>
              ) : (
                <span>
                  {g.unlocked}/{g.total}
                </span>
              )}
              <span>{formatHours(g.minutes)}</span>
            </>
          ) : (
            <span>{formatHours(g.minutes)}</span>
          )}
        </div>
      </div>
      {menuPos && (
        <div
          ref={menuRef}
          className="cover-ctx-menu"
          role="menu"
          style={{ left: menuPos.x, top: menuPos.y }}
        >
          {g.installed ? (
            <button
              type="button"
              className="gmenu-item"
              role="menuitem"
              onClick={() => void runAction(() => launchGame(g.id))}
            >
              <Play weight="fill" />
              Jogar
            </button>
          ) : steamAppId ? (
            <button
              type="button"
              className="gmenu-item"
              role="menuitem"
              onClick={() =>
                void runAction(() => openUrl(`steam://install/${steamAppId}`))
              }
            >
              <DownloadSimple />
              Instalar na Steam
            </button>
          ) : null}
          {g.folder && (
            <button
              type="button"
              className="gmenu-item"
              role="menuitem"
              onClick={() => void runAction(() => openGameFolder(g.id))}
            >
              <FolderOpen />
              Abrir pasta
            </button>
          )}
          {steamAppId && (
            <button
              type="button"
              className="gmenu-item"
              role="menuitem"
              onClick={() =>
                void runAction(() =>
                  openUrl(`https://store.steampowered.com/app/${steamAppId}`),
                )
              }
            >
              <ArrowSquareOut />
              Página na Steam
            </button>
          )}
          <button
            type="button"
            className="gmenu-item"
            role="menuitem"
            onClick={() =>
              void runAction(
                () => updateGame(g.id, { finished: !g.finished }),
                true,
              )
            }
          >
            <Check weight={g.finished ? "bold" : "regular"} />
            {g.finished ? "Desmarcar finalizado" : "Marcar finalizado"}
          </button>
          <button
            type="button"
            className="gmenu-item"
            role="menuitem"
            onClick={() =>
              void runAction(() => updateGame(g.id, { hidden: !g.hidden }), true)
            }
          >
            {g.hidden ? <Eye /> : <EyeSlash />}
            {g.hidden ? "Mostrar na biblioteca" : "Esconder"}
          </button>
        </div>
      )}
      {error && <small role="alert">{error}</small>}
    </article>
  );
}

export const Cover = memo(CoverInner);
