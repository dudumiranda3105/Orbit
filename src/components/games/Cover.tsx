import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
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
} from "../../ui";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  type GameCard,
  launchGame,
  openGameFolder,
  pickImage,
  updateGame,
} from "../../lib/services/api";
import { playTime } from "../../lib/utils/format";
import { media } from "../../lib/utils/media";
import { CoverCrew, isAlsoMine } from "./CoverCrew";
import "./Cover.css";

type CoverSource = Pick<GameCard, "cover" | "steamAppid">;

function extractSteamAppId(g: CoverSource): number | null {
  if (g.steamAppid) return g.steamAppid;
  if (g.cover) {
    const match = g.cover.match(/\/apps\/(\d+)\//);
    if (match) return Number(match[1]);
  }
  return null;
}

export function coverCandidates(g: CoverSource): string[] {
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

const HORIZON = "M0 240Q81 214 162 240";

// O menu mora no body, mas os eventos do portal subiriam pela árvore do React.
const stop = (e: SyntheticEvent) => e.stopPropagation();

// Altura da curva do horizonte em t (0 a 1), no viewBox 162x243.
const horizonY = (t: number) => (1 - t) ** 2 * 240 + 2 * t * (1 - t) * 214 + t * t * 240;

function Horizon({ progress }: { progress: number }) {
  const dash = {
    d: HORIZON,
    pathLength: 100,
    strokeDasharray: `${progress * 100} 101`,
    style: { "--lit": progress * 100 } as CSSProperties,
  };
  return (
    <svg className="hc-horizon" viewBox="0 0 162 243" fill="none" aria-hidden="true">
      <path className="hc-ground" d="M-1 240.4L0 240Q81 214 162 240L163 240.4V247H-1Z" />
      <path className="hc-base" d={HORIZON} />
      {progress > 0 && (
        <>
          <path className="hc-progress glow" {...dash} />
          <path className="hc-progress" {...dash} />
        </>
      )}
      {progress > 0 && progress < 1 && (
        <circle className="hc-dot" cx={162 * progress} cy={horizonY(progress)} r="3.4" />
      )}
    </svg>
  );
}

function CoverInner({
  game: g,
  onChange,
  onSelectOwner,
  ownSteamId,
}: {
  game: GameCard;
  onChange?: () => void;
  onSelectOwner?: (steamId: string) => void;
  ownSteamId?: string | null;
}) {
  const candidates = useMemo(() => coverCandidates(g), [g]);
  const [tryIndex, setTryIndex] = useState(0);
  const [prevKey, setPrevKey] = useState(g.cover ?? "");
  const [error, setError] = useState("");
  const [menuPos, setMenuPos] = useState<{ x: number; y: number; keyboard: boolean } | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  if ((g.cover ?? "") !== prevKey) {
    setPrevKey(g.cover ?? "");
    setTryIndex(0);
  }

  // Se o foco estava no menu, ele volta a quem abriu, sem rolar a página.
  function closeMenu() {
    if (menuRef.current?.contains(document.activeElement))
      openerRef.current?.focus({ preventScroll: true });
    setMenuPos(null);
  }

  useEffect(() => {
    if (!menuPos) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Tab" && menuRef.current?.contains(document.activeElement)) e.preventDefault();
      else if (e.key !== "Escape") return;
      closeMenu();
    }
    function onClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuPos(null);
      }
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    // o menu é fixo: se a página rola ou muda de tamanho, ele sai do lugar
    window.addEventListener("scroll", closeMenu, true);
    window.addEventListener("resize", closeMenu);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
      window.removeEventListener("scroll", closeMenu, true);
      window.removeEventListener("resize", closeMenu);
    };
  }, [menuPos]);

  // Mantém o menu dentro da janela; pelo teclado, o foco vai para o primeiro item.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menuPos || !menu) return;
    const fit = (at: number, size: number, room: number) =>
      Math.max(8, Math.min(at, room - size - 8)) + "px";
    menu.style.left = fit(menuPos.x, menu.offsetWidth, window.innerWidth);
    menu.style.top = fit(menuPos.y, menu.offsetHeight, window.innerHeight);
    if (menuPos.keyboard) menu.querySelector("button")?.focus({ preventScroll: true });
  }, [menuPos]);

  function openMenu(x: number, y: number, keyboard: boolean) {
    openerRef.current = document.activeElement as HTMLElement | null;
    setMenuPos({ x, y, keyboard });
  }

  const time = playTime(g);
  const currentSrc = candidates[tryIndex];
  const empty = !currentSrc;
  const steamAppId = extractSteamAppId(g);
  const platinum = g.total > 0 && (g.complete || g.unlocked >= g.total);
  const progress = platinum ? 1 : g.total > 0 ? Math.min(1, g.unlocked / g.total) : 0;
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
    closeMenu();
    setError("");
    try {
      await fn();
      if (refresh) onChange?.();
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <>
      <article
        className={
          "horizon-card" +
          (isUninstalledSteam ? " uninstalled" : "") +
          (platinum ? " is-full" : "") +
          (empty ? " no-cover" : "")
        }
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu(e.clientX, e.clientY, e.detail === 0 && e.button !== 2);
        }}
      >
        <div className="hc-art">
          <div className="hc-pic">
            {empty ? (
              <button className="choose" onClick={choose}>
                <ImageSquare size={32} />
                Sem capa, escolher imagem
              </button>
            ) : (
              <Link to={"/jogo/" + g.id} aria-label={"Abrir " + g.name}>
                <img
                  loading="lazy"
                  decoding="async"
                  src={media(currentSrc)}
                  alt=""
                  onError={() => setTryIndex((i) => i + 1)}
                />
              </Link>
            )}
          </div>

          <Horizon progress={progress} />

          {g.finished && (
            <span className="hc-finished" role="img" title="Finalizado" aria-label="Finalizado">
              <Check size={12} weight="bold" />
            </span>
          )}

          {g.installed ? (
            <button
              type="button"
              className="hc-act"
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
              className="hc-act install"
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
          ) : null}

          <button
            type="button"
            className="hc-more"
            aria-label={`Opções de ${g.name}`}
            title="Mais opções"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              openMenu(rect.left, rect.bottom + 6, e.detail === 0);
            }}
          >
            <DotsThree size={18} weight="bold" />
          </button>
        </div>
        <Link className="hc-name" to={"/jogo/" + g.id} title={g.name}>
          {g.name}
        </Link>
        <div className="hc-meta">
          {isUninstalledSteam && (
            <span className="hc-off" role="img" title="Não instalado" aria-label="Não instalado">
              <DownloadSimple />
            </span>
          )}
          {g.total > 0 &&
            (platinum ? (
              <b className="full">Órbita fechada</b>
            ) : (
              <b>
                {g.unlocked}/{g.total}
              </b>
            ))}
          {time && <span>{time}</span>}
        </div>
        {g.sharedBy && g.sharedBy.length > 0 && !isAlsoMine(g.sharedBy, ownSteamId) && (
          <CoverCrew owners={g.sharedBy} onSelect={onSelectOwner} />
        )}
        {error && <small role="alert">{error}</small>}
      </article>
      {menuPos &&
        createPortal(
          <div
            ref={menuRef}
            className="cover-ctx-menu"
            role="menu"
            style={{ left: menuPos.x, top: menuPos.y }}
            onClick={stop}
            onDoubleClick={stop}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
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
          </div>,
          document.body,
        )}
    </>
  );
}

export const Cover = memo(CoverInner);
