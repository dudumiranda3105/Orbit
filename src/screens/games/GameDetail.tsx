import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ArrowSquareOut,
  Button,
  Check,
  CrownSimple,
  DotsThree,
  DownloadSimple,
  Eye,
  EyeSlash,
  FileCode,
  FolderOpen,
  ImageSquare,
  MagnifyingGlass,
  PencilSimple,
  Play,
  SkyDialog,
  SplitHorizontal,
  Star,
} from "../../ui";
import {
  dismissIdentify,
  getGame,
  getSettings,
  openGameFolder,
  openRetroPage,
  pickImage,
  setGameAppid,
  splitSource,
  updateGame,
  type GameDetail as Game,
  type GamePatch,
  type SteamMatch,
} from "../../lib/services/api";
import {
  capitalize,
  formatHours,
  formatLongDate,
  formatPct,
  playTime,
  relativeDay,
  sourceLabel,
} from "../../lib/utils/format";
import { media } from "../../lib/utils/media";
import { useGamePlay } from "../../lib/hooks/useGamePlay";
import { useCoverSrc } from "../../components/games/useCoverSrc";
import { GameAchievements, NO_FILTERS, type DayFlash } from "../../components/games/GameAchievements";
import { GameClimb } from "../../components/games/GameClimb";
import { baseName, IdentifyGame } from "../../components/games/IdentifyGame";
import { SharedByAvatars } from "../../components/games/SharedByAvatars";
import { SourceIcon } from "../../components/shared/SourceIcon";
import "./GameDetail.css";

/** Encurta o caminho no meio, mantendo o disco e as duas últimas pastas. */
export function shortPath(p: string) {
  const parts = p.split(/[\\/]/).filter(Boolean);
  if (p.length <= 32 || parts.length < 4) return p;
  const separator = p.match(/[\\/]/)?.[0] ?? "\\";
  const root = p.match(/^[\\/]{1,2}/)?.[0] ?? "";
  return root + [parts[0], "…", ...parts.slice(-2)].join(separator);
}

/** O hero do jogo; sem ele, a capa bem desfocada; sem as duas, o fundo liso. */
function Art({ game: g }: { game: Game }) {
  const [broken, setBroken] = useState<string | null>(null);
  const cover = useCoverSrc(g);
  const hero = g.hero && g.hero !== broken ? g.hero : null;
  return (
    <div className="gd-art" aria-hidden="true">
      {hero ? (
        <img src={media(hero)} alt="" onError={() => setBroken(hero)} />
      ) : (
        cover.src && <img className="gd-blur" src={media(cover.src)} alt="" onError={cover.onError} />
      )}
    </div>
  );
}

function Title({ game: g }: { game: Game }) {
  const [broken, setBroken] = useState<string | null>(null);
  return g.logo && g.logo !== broken ? (
    <h1 className="gd-logo">
      <img src={media(g.logo)} alt={g.name} onError={() => setBroken(g.logo)} />
    </h1>
  ) : (
    <h1>{g.name}</h1>
  );
}

function Rating({ value, onRate }: { value: number | null; onRate: (rating: number | null) => void }) {
  const [hover, setHover] = useState(0);
  const lit = hover || value || 0;
  return (
    <div className="gd-rating" role="group" aria-label="Sua nota" onPointerLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          type="button"
          key={n}
          aria-label={n === 1 ? "1 estrela" : `${n} estrelas`}
          aria-pressed={value === n}
          className={n <= lit ? "gd-on" : ""}
          onPointerEnter={() => setHover(n)}
          onClick={() => {
            if (value === n) setHover(0);
            onRate(value === n ? null : n);
          }}
        >
          <Star size={19} weight={n <= lit ? "fill" : "regular"} />
        </button>
      ))}
    </div>
  );
}

function Numbers({ game: g }: { game: Game }) {
  const known = playTime(g) !== "";
  const short = g.minutes > 0 && g.minutes < 60;
  const time = short ? g.minutes : Math.floor(g.minutes / 60);
  const unit = short
    ? time === 1
      ? "minuto jogado"
      : "minutos jogados"
    : time === 1
      ? "hora jogada"
      : "horas jogadas";
  return (
    <div className="gd-nums">
      {known && (
        <p>
          <b>{time.toLocaleString("pt-BR")}</b>
          <span>{unit}</span>
        </p>
      )}
      {g.total > 0 && (
        <p>
          <b>
            {g.unlocked}
            <small>/{g.total}</small>
          </b>
          <span>conquistas</span>
        </p>
      )}
    </div>
  );
}

/** Jogo de loja já vem identificado. */
const STORE = ["steam", "steam_family", "epic", "gog"];

/** O diálogo "É este jogo?" para um jogo sem loja que já está na Biblioteca. */
function Identify({ game: g, onClose }: { game: Game; onClose: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const swap = !!g.steamAppid;
  const save = useMutation({
    // nome escrito pela pessoa fica; só o provisório ("Jogo 123") recebe o da Steam
    mutationFn: (m: SteamMatch) =>
      setGameAppid(g.id, m.appid, /^Jogo \d+$/.test(g.name) ? m.name : undefined),
    onSuccess: ({ gameId }) => {
      onClose();
      // o jogo pode ter sido juntado com outro
      if (gameId !== g.id) {
        navigate("/jogo/" + gameId, { replace: true });
        client.removeQueries({ queryKey: ["game", g.id] });
      }
      void client.invalidateQueries();
    },
  });
  return (
    <SkyDialog labelledBy="gd-identify" busy={save.isPending} onClose={onClose}>
      <IdentifyGame
        titleId="gd-identify"
        subject={{ gameId: g.id }}
        folderName={g.folder ? baseName(g.folder) : g.name}
        folderPath={g.folder ?? undefined}
        context="game"
        choose={swap}
        note={swap ? "As conquistas que você já ganhou são mantidas." : undefined}
        busy={save.isPending}
        error={save.error ? String(save.error) : undefined}
        onEdit={save.reset}
        onConfirm={save.mutate}
      />
    </SkyDialog>
  );
}

/** A pergunta logo abaixo do topo, para o jogo que o Orbit não reconheceu. */
function Ask({ game: g, onIdentify }: { game: Game; onIdentify: () => void }) {
  const client = useQueryClient();
  const [hidden, setHidden] = useState(false);
  const dismiss = useMutation({
    mutationFn: () => dismissIdentify(g.id),
    onSuccess: () => void client.invalidateQueries(),
    onError: () => setHidden(false),
  });
  // some na hora; com erro, volta
  if (hidden) return null;
  return (
    <div className="gd-wrap">
      <section className="gd-ask" aria-labelledby="gd-ask">
        <div>
          <h2 id="gd-ask">Qual é este jogo?</h2>
          <p>O Orbit precisa saber para mostrar as conquistas.</p>
          {dismiss.error && <p role="alert">{String(dismiss.error)}</p>}
        </div>
        <div className="gd-ask-actions">
          <Button variant="accent" onClick={onIdentify}>
            Identificar
          </Button>
          <button type="button" className="ig-link" onClick={() => {
              // a faixa some: o foco não pode ir para o nada
              document.querySelector<HTMLElement>(".gd-menu button")?.focus();
              setHidden(true);
              dismiss.mutate();
            }}
          >
            Não perguntar mais
          </button>
        </div>
      </section>
    </div>
  );
}

function GameMenu({
  game: g,
  patch,
  onError,
  onIdentify,
}: {
  game: Game;
  patch: (patch: GamePatch) => void;
  onError: (error: string) => void;
  onIdentify: () => void;
}) {
  const client = useQueryClient();
  const [isOpen, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // jogo retrô vem do RetroAchievements: não há o que identificar nem executável
  const retro = g.sources.includes("retro");

  const splitMut = useMutation({
    mutationFn: (sourceId: number) => splitSource(sourceId),
    onSuccess: () => {
      onError("");
      void client.invalidateQueries();
    },
    onError: (e) => onError(String(e)),
  });

  useEffect(() => {
    if (!isOpen) return;
    const close = () => {
      setOpen(false);
      setRenaming(false);
    };
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      close();
      button.current?.focus();
    }
    function onClick(e: MouseEvent) {
      if (wrap.current && !wrap.current.contains(e.target as Node)) close();
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [isOpen]);

  async function changeCover() {
    onError("");
    try {
      const cover = await pickImage("cover", g.id);
      if (cover) patch({ cover });
    } catch (e) {
      onError(String(e));
    }
  }

  async function changeExe() {
    onError("");
    try {
      const file = await open({
        multiple: false,
        filters: [{ name: "Executável", extensions: ["exe"] }],
      });
      if (typeof file === "string" && file) patch({ exePath: file });
    } catch (e) {
      onError(String(e));
    }
  }

  return (
    <div className="gmenu-wrap gd-menu" ref={wrap}>
      <Button
        ref={button}
        variant="glass"
        iconOnly
        aria-label="Opções do jogo"
        aria-expanded={isOpen}
        onClick={() => {
          setOpen((v) => !v);
          setRenaming(false);
        }}
      >
        <DotsThree size={22} weight="bold" />
      </Button>
      {isOpen && (
        <div className="gmenu" role="group" aria-label="Opções do jogo">
          <button type="button" className="gmenu-item" onClick={() => patch({ finished: !g.finished })}>
            <Check weight={g.finished ? "bold" : "regular"} />
            {g.finished ? "Desmarcar finalizado" : "Marcar como finalizado"}
          </button>

          <div className="gmenu-row">
            <span>Favorito</span>
            <div className="gmenu-pills">
              {[1, 2, 3, 4, 5].map((rank) => (
                <button
                  key={rank}
                  type="button"
                  aria-label={`Favorito ${rank}`}
                  aria-pressed={g.favoriteRank === rank}
                  className={"rank-btn" + (g.favoriteRank === rank ? " on" : "")}
                  onClick={() => patch({ favoriteRank: g.favoriteRank === rank ? null : rank })}
                >
                  {rank}
                </button>
              ))}
            </div>
          </div>

          <div className="gmenu-sep" />

          {!retro && !g.sourceList.some((s) => STORE.includes(s.kind)) && (
            <button
              type="button"
              className="gmenu-item"
              onClick={() => {
                setOpen(false);
                // o diálogo devolve o foco para quem o abriu
                button.current?.focus();
                onIdentify();
              }}
            >
              <MagnifyingGlass />
              {g.steamAppid ? "Trocar jogo da Steam" : "Identificar jogo"}
            </button>
          )}
          <button type="button" className="gmenu-item" onClick={changeCover}>
            <ImageSquare />
            Trocar capa
          </button>
          {!retro && (
            <button type="button" className="gmenu-item" onClick={changeExe}>
              <FileCode />
              Trocar executável
            </button>
          )}

          {renaming ? (
            <form
              className="gmenu-rename"
              onSubmit={(e) => {
                e.preventDefault();
                const next = draftName.trim();
                if (next && next !== g.name) patch({ name: next });
                setRenaming(false);
              }}
            >
              <input
                aria-label="Novo nome do jogo"
                autoFocus
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
              />
              <Button type="submit" variant="accent" size="sm">
                Salvar
              </Button>
            </form>
          ) : (
            <button
              type="button"
              className="gmenu-item"
              onClick={() => {
                setDraftName(g.name);
                setRenaming(true);
              }}
            >
              <PencilSimple />
              Renomear
            </button>
          )}

          <button type="button" className="gmenu-item" onClick={() => patch({ hidden: !g.hidden })}>
            {g.hidden ? <Eye /> : <EyeSlash />}
            {g.hidden ? "Mostrar na biblioteca" : "Esconder"}
          </button>

          {g.sourceList.length > 1 && (
            <>
              <div className="gmenu-sep" />
              <div className="gmenu-sub">Origens juntadas</div>
              {g.sourceList.map((src) => (
                <div key={src.id} className="gmenu-src">
                  <span>
                    <SourceIcon kind={src.kind} />
                    {sourceLabel(src.kind)}
                  </span>
                  <Button size="sm" disabled={splitMut.isPending} onClick={() => splitMut.mutate(src.id)}>
                    <SplitHorizontal size={14} />
                    Separar
                  </Button>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function About({ game: g }: { game: Game }) {
  const { data: settings } = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const [error, setError] = useState("");
  const run = (task: Promise<unknown>) => {
    setError("");
    task.catch((e) => setError(String(e)));
  };
  const dated = g.achievements
    .flatMap((a) => (a.unlockedAt ? [a.unlockedAt] : []))
    .sort((a, b) => a - b);
  // a mesma conta do marco da Subida: só o que foi ganho e tem porcentagem
  const rarest = g.achievements
    .filter((a) => a.unlockedAt !== null && a.globalPct)
    .sort((a, b) => a.globalPct! - b.globalPct!)[0];
  const session = g.lastSession;

  const facts: [string, ReactNode][] = [];
  if (g.platform) facts.push(["Console", g.platform]);
  if (g.lastPlayed) facts.push(["Última vez jogado", capitalize(relativeDay(g.lastPlayed))]);
  if (session)
    facts.push([
      "Última sessão",
      `${formatHours(session.minutes)}, ${
        session.unlocks === 0
          ? "nenhuma conquista"
          : session.unlocks === 1
            ? "1 conquista"
            : `${session.unlocks} conquistas`
      }`,
    ]);
  if (g.firstPlayed) facts.push(["Primeira vez jogado", formatLongDate(g.firstPlayed)]);
  if (dated.length) {
    facts.push(["Primeira conquista", formatLongDate(dated[0])]);
    facts.push(["Última conquista", formatLongDate(dated[dated.length - 1])]);
  }
  if (rarest)
    facts.push([
      "Mais rara",
      <>
        {rarest.name} <em>{formatPct(rarest.globalPct!)}</em>
      </>,
    ]);
  // duas origens sem loja têm o mesmo nome: uma linha basta
  const origins = g.sources.filter(
    (kind, i) => g.sources.findIndex((k) => sourceLabel(k) === sourceLabel(kind)) === i,
  );
  if (g.sources.length)
    facts.push([
      "Origem",
      <span className="gd-inline">
        {origins.map((kind) => (
          <span key={kind} className="gd-inline">
            <SourceIcon kind={kind} size={17} />
            {sourceLabel(kind)}
          </span>
        ))}
      </span>,
    ]);
  // a própria pessoa não compartilha o jogo consigo mesma
  const others = g.sharedBy?.filter((o) => o.steamId !== settings?.steamId) ?? [];
  if (others.length)
    facts.push([
      others.length === g.sharedBy?.length ? "Compartilhado por" : "Também têm",
      <SharedByAvatars owners={others} />,
    ]);
  if (g.folder) facts.push(["Pasta", <span className="gd-path" title={g.folder}>{shortPath(g.folder)}</span>]);
  if (g.finished) facts.push(["Situação", "Finalizado"]);
  if (g.favoriteRank !== null)
    facts.push([
      "Favorito",
      <span className="gd-inline">
        <CrownSimple weight="fill" size={17} />
        {g.favoriteRank}º da sua lista
      </span>,
    ]);
  const steam = g.steamAppid;
  const retro = g.sourceList.find((s) => s.kind === "retro");

  return (
    <section className="gd-about">
      <h2>Sobre</h2>
      <dl>
        {facts.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {(g.folder || steam || retro) && (
        <div className="gd-links">
          {g.folder && (
            <button type="button" onClick={() => run(openGameFolder(g.id))}>
              <FolderOpen size={17} />
              Abrir pasta
            </button>
          )}
          {retro && (
            <button type="button" onClick={() => run(openRetroPage(Number(retro.storeId)))}>
              <ArrowSquareOut size={17} />
              Página no RetroAchievements
            </button>
          )}
          {steam && (
            <>
              <button
                type="button"
                onClick={() => run(openUrl(`https://store.steampowered.com/app/${steam}`))}
              >
                <ArrowSquareOut size={17} />
                Página na Steam
              </button>
              <button
                type="button"
                onClick={() => run(openUrl(`https://steamcommunity.com/app/${steam}/guides/`))}
              >
                <ArrowSquareOut size={17} />
                Guias
              </button>
            </>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function GamePage({ game: g }: { game: Game }) {
  const client = useQueryClient();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [flash, setFlash] = useState<DayFlash | null>(null);
  const [actionError, setActionError] = useState("");
  const [identifying, setIdentifying] = useState(false);
  const identify = () => setIdentifying(true);
  const { install, available, play } = useGamePlay(g);
  const patchMut = useMutation({
    mutationFn: (patch: GamePatch) => updateGame(g.id, patch),
    onSuccess: () => {
      setActionError("");
      void client.invalidateQueries();
    },
    onError: (e) => setActionError(String(e)),
  });
  const climbs = !g.epicNotice && g.achievements.length > 0;

  return (
    <main id="jogo">
      <section className={"gd-top" + (climbs ? "" : " gd-flat")}>
        <Art game={g} />
        <div className="gd-wrap gd-head">
          <div className="gd-id">
            <Title game={g} />
            <div className="gd-actions">
              {available && (
                <Button variant="accent" disabled={play.isPending} onClick={() => play.mutate()}>
                  {install ? <DownloadSimple size={17} /> : <Play weight="fill" size={17} />}
                  {install ? "Instalar" : "Jogar"}
                </Button>
              )}
              <GameMenu
                game={g}
                patch={patchMut.mutate}
                onError={setActionError}
                onIdentify={identify}
              />
              <Rating value={g.rating} onRate={(rating) => patchMut.mutate({ rating })} />
            </div>
            {play.error && <p role="alert">{String(play.error)}</p>}
            {actionError && <p role="alert">{actionError}</p>}
          </div>
          <Numbers game={g} />
        </div>
        {climbs && (
          <div className="gd-wrap">
            <GameClimb
              achievements={g.achievements}
              onDay={(day, focus) => {
                setFilters(NO_FILTERS);
                setFlash((last) => ({ day, focus, seq: (last?.seq ?? 0) + 1 }));
              }}
            />
          </div>
        )}
      </section>
      {g.needsIdentify && <Ask game={g} onIdentify={identify} />}
      {identifying && <Identify game={g} onClose={() => setIdentifying(false)} />}
      <div className="gd-wrap gd-page">
        <GameAchievements game={g} filters={filters} onFilters={setFilters} flash={flash} />
        <About game={g} />
      </div>
    </main>
  );
}

export function GameDetail() {
  const id = Number(useParams().id);
  const { data: g, error, refetch } = useQuery({
    queryKey: ["game", id],
    queryFn: () => getGame(id),
    enabled: Number.isFinite(id),
  });

  if (error) {
    return (
      <main className="empty-page">
        <p role="alert">{String(error)}</p>
        <Button onClick={() => refetch()}>Tentar de novo</Button>
      </main>
    );
  }
  if (!g) return <main className="empty-page">Carregando jogo…</main>;
  // a chave reinicia filtros, menu, gráfico e erros ao trocar de jogo
  return <GamePage key={g.id} game={g} />;
}
