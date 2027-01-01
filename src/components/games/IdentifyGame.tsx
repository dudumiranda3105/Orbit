import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { identifyGame, type IdentifyResult, type SteamMatch } from "../../lib/services/api";
import { media } from "../../lib/utils/media";
import { Button, CheckCircle, GameController, MagnifyingGlass } from "../../ui";
import { PathText } from "../shared/PathText";
import "./IdentifyGame.css";

/** Espera depois da última tecla antes de buscar. */
const TYPING = 450;
/** Até aqui um clique repetido ainda é o clique duplo que trocou a tela. */
const DOUBLE_CLICK_MS = 500;

/** A pasta de um arquivo, com as barras como vieram. */
export const dirName = (path: string) => path.replace(/[\\/][^\\/]*$/, "");
export const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

type Mode = "searching" | "found" | "choose" | "none" | "offline";

const modeOf = (status: IdentifyResult["status"]): Mode =>
  status === "none" ? "none" : status === "offline" ? "offline" : "found";

const TITLES: Record<Mode, string> = {
  searching: "Procurando o jogo",
  found: "É este jogo?",
  choose: "Qual é o jogo?",
  none: "Não achei este jogo",
  offline: "Sem internet agora",
};

function text(mode: Mode, adding: boolean) {
  if (mode === "searching") return "Procurando na Steam.";
  if (mode === "found")
    return "Achei pelo nome da pasta. Confirme para trazer a capa e as conquistas.";
  if (mode === "choose") return "Digite o nome ou cole o link da Steam.";
  if (mode === "none")
    return (
      "Tente outro nome ou cole o link da Steam." +
      (adding ? " Você também pode adicionar sem identificar." : "")
    );
  return adding
    ? "Adicione o jogo mesmo assim. O Orbit pergunta de novo quando a conexão voltar."
    : "Tente de novo quando a conexão voltar.";
}

export interface IdentifyGameProps {
  titleId: string;
  subject: { exePath: string } | { gameId: number };
  folderName: string;
  folderPath?: string;
  /** Resultado já buscado; sem ele, o componente busca sozinho. */
  initial?: IdentifyResult;
  /** Quem chamou ainda está buscando. */
  waiting?: boolean;
  /** Começa na lista, sem escolha. */
  choose?: boolean;
  /** Na página do jogo não há o que "adicionar". */
  context?: "add" | "game";
  note?: string;
  busy?: boolean;
  error?: string;
  /** Jogo já confirmado: mostra só ele, com as ações de quem chamou. */
  confirmed?: SteamMatch | null;
  confirmedActions?: ReactNode;
  /** A pessoa voltou a escolher depois de ter confirmado. */
  onChange?: () => void;
  /** Mudou a busca ou a escolha: erro antigo de quem chamou já não vale. */
  onEdit?: () => void;
  skipLabel?: string;
  onConfirm: (match: SteamMatch) => void;
  onSkip?: () => void;
}

export function IdentifyGame({
  titleId,
  subject,
  folderName,
  folderPath,
  initial,
  waiting = false,
  choose = false,
  context = "add",
  note,
  busy = false,
  error,
  confirmed = null,
  confirmedActions,
  onChange,
  onEdit,
  skipLabel,
  onConfirm,
  onSkip,
}: IdentifyGameProps) {
  const [mode, setMode] = useState<Mode>(
    !initial ? "searching" : choose ? "choose" : modeOf(initial.status),
  );
  const [matches, setMatches] = useState(initial?.matches ?? []);
  const [picked, pick] = useState<number | null>(
    initial?.matches[0]?.appid ?? null,
  );
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState("");
  const [broken, setBroken] = useState<string[]>([]);
  const request = useRef(0);
  const timer = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const primary = useRef<HTMLDivElement>(null);
  const changedAt = useRef(0);
  const ids = useId();

  async function search(typed: string) {
    const mine = ++request.current;
    setLoading(true);
    setFailed("");
    try {
      const result = await identifyGame(typed ? { ...subject, query: typed } : subject);
      if (mine !== request.current) return;
      const first = result.matches[0]?.appid ?? null;
      setMatches(result.matches);
      if (typed) {
        setMode(result.matches.length ? "choose" : modeOf(result.status));
        pick(first);
      } else {
        setMode(choose && result.matches.length ? "choose" : modeOf(result.status));
        pick(choose ? null : first);
      }
    } catch (e) {
      if (mine !== request.current) return;
      setFailed(String(e));
      setMode((m) => (m === "searching" ? "choose" : m));
    }
    setLoading(false);
  }

  useEffect(() => {
    if (!initial && !waiting) void search("");
    return () => {
      clearTimeout(timer.current);
      request.current++;
    };
    // só na entrada: trocar de assunto remonta o componente
  }, []);

  /** Mexer na busca em "É este jogo?" ou no confirmado leva à lista, sem escolha. */
  function edit() {
    onEdit?.();
    if (confirmed) {
      include(confirmed);
      onChange?.();
    } else if (mode === "searching") {
      // a primeira resposta chegaria por cima de quem já está escrevendo
      request.current++;
      setLoading(false);
    } else if (mode !== "found") return;
    pick(null);
    setMode("choose");
  }
  function include(match: SteamMatch) {
    setMatches((list) =>
      list.some((m) => m.appid === match.appid) ? list : [match, ...list],
    );
  }
  /** Escolha à mão vale mais que a busca que ainda não respondeu. */
  function take(appid: number) {
    clearTimeout(timer.current);
    request.current++;
    setLoading(false);
    onEdit?.();
    pick(appid);
  }
  function type(value: string) {
    setQuery(value);
    edit();
    clearTimeout(timer.current);
    const typed = value.trim();
    if (typed.length < 2) return;
    timer.current = window.setTimeout(() => void search(typed), TYPING);
  }
  function submit() {
    clearTimeout(timer.current);
    const typed = query.trim();
    if (typed.length < 2) return input.current?.focus();
    edit();
    void search(typed);
  }

  const shown = confirmed
    ? [confirmed]
    : mode === "found"
      ? matches.slice(0, 1)
      : mode === "choose"
        ? matches
        : [];
  const selected = confirmed?.appid ?? picked;
  const chosen = shown.find((m) => m.appid === selected);
  const view = confirmed ? "confirmed" : mode;

  useLayoutEffect(() => {
    changedAt.current = performance.now();
  }, [view]);
  /** O segundo clique de um clique duplo cai no botão da tela nova. */
  function doubled(e: MouseEvent) {
    if (e.detail < 2 || performance.now() - changedAt.current >= DOUBLE_CLICK_MS) return;
    e.preventDefault();
    e.stopPropagation();
  }

  // o foco segue a tela: o botão principal quando há resposta, o campo quando é para escrever
  useEffect(() => {
    if (view === "searching") return;
    const main = primary.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    if (view === "found" || view === "confirmed") main?.focus();
    else input.current?.focus();
  }, [view]);

  function confirm(match: SteamMatch) {
    const cover = [match.cover, match.wide].find((c) => c && !broken.includes(c)) ?? "";
    onConfirm(cover === match.cover ? match : { ...match, cover });
  }
  function reject() {
    setMatches((list) => list.slice(1));
    pick(null);
    setMode("choose");
  }
  function change() {
    pick(confirmed?.appid ?? null);
    if (confirmed) include(confirmed);
    setMode("choose");
    onChange?.();
  }

  function arrows(e: KeyboardEvent<HTMLDivElement>) {
    const at = shown.findIndex((m) => m.appid === selected);
    const last = shown.length - 1;
    let next: number;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") next = at >= last ? 0 : at + 1;
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = at <= 0 ? last : at - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    else return;
    e.preventDefault();
    if (confirmed || !shown[next]) return;
    take(shown[next].appid);
    e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[next].focus();
  }

  const title = confirmed ? confirmed.name : TITLES[mode];
  const about = confirmed
    ? "O Orbit vai trazer a capa e a lista de conquistas."
    : text(mode, context === "add");
  const skip = onSkip && skipLabel;

  return (
    <div className="ig" ref={root}>
      <h2 id={titleId}>{title}</h2>
      <p className="ig-about" role="status">
        {about}
      </p>
      {note && <p className="ig-note">{note}</p>}
      <form
        className="ig-search"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <MagnifyingGlass size={24} />
        <input
          ref={input}
          aria-label="Nome ou link do jogo"
          placeholder="Nome ou link da Steam"
          value={query}
          disabled={waiting || busy}
          onChange={(e) => type(e.target.value)}
          data-autofocus={view === "choose" || view === "none" ? true : undefined}
        />
      </form>
      <Link
        name={folderName}
        path={folderPath}
        searching={mode === "searching" && !confirmed}
        draw={`${selected}${confirmed ? "ok" : ""}`}
      >
        <div
          className={"ig-list" + (loading && mode !== "searching" ? " ig-busy" : "")}
          role={shown.length ? "radiogroup" : undefined}
          aria-label={shown.length ? "Jogos encontrados" : undefined}
          onKeyDown={arrows}
        >
          {shown.map((m, i) => {
            const src = [m.cover, m.wide].find((c) => c && !broken.includes(c));
            const on = m.appid === selected;
            return (
              <button
                key={m.appid}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on || (!chosen && i === 0) ? 0 : -1}
                disabled={busy}
                onClick={() => !confirmed && take(m.appid)}
              >
                {src ? (
                  <img
                    src={media(src)}
                    alt=""
                    decoding="async"
                    onError={() => setBroken((list) => [...list, src])}
                  />
                ) : (
                  <i>
                    <GameController size={22} />
                  </i>
                )}
                <b id={ids + m.appid}>{m.name}</b>
                {confirmed && <CheckCircle size={24} />}
              </button>
            );
          })}
          {!shown.length && mode !== "searching" && (
            <p>
              {mode === "offline"
                ? "A Steam não respondeu."
                : mode === "none"
                  ? "Nenhum jogo com esse nome."
                  : "Busque pelo nome para ver os jogos."}
            </p>
          )}
        </div>
      </Link>
      {(failed || error) && (
        <p role="alert" className="sky-error">
          {error || failed}
        </p>
      )}
      <div
        className="ig-actions"
        ref={primary}
        onClickCapture={doubled}
        // Enter segurado não pode cair no botão da tela nova
        onKeyDownCapture={(e) => e.key === "Enter" && e.repeat && e.preventDefault()}
      >
        {confirmed ? (
          <>
            {confirmedActions}
            <Button disabled={busy} onClick={change}>
              Trocar
            </Button>
          </>
        ) : mode === "found" && chosen ? (
          <>
            <Button
              variant="accent"
              disabled={busy}
              aria-describedby={ids + chosen.appid}
              onClick={() => confirm(chosen)}
            >
              É este
            </Button>
            <Button disabled={busy} onClick={reject}>
              Não é
            </Button>
          </>
        ) : mode === "choose" ? (
          <Button
            variant="accent"
            disabled={busy || loading || !chosen}
            onClick={() => chosen && confirm(chosen)}
          >
            {chosen ? "Usar " + chosen.name : "Escolha um jogo"}
          </Button>
        ) : mode === "none" ? (
          <Button variant="accent" disabled={busy} onClick={submit}>
            Buscar
          </Button>
        ) : mode === "offline" ? (
          <>
            {onSkip && (
              <Button variant="accent" disabled={busy} onClick={onSkip}>
                Adicionar mesmo assim
              </Button>
            )}
            <Button
              variant={onSkip ? "soft" : "accent"}
              disabled={busy || loading}
              onClick={() => void search(query.trim())}
            >
              Tentar de novo
            </Button>
          </>
        ) : null}
        {!confirmed && mode !== "offline" && skip && (
          <button type="button" className="ig-link" disabled={busy} onClick={onSkip}>
            {skipLabel}
          </button>
        )}
      </div>
    </div>
  );
}

/** A pasta à esquerda, ligada por uma linha à escolha da lista. */
function Link({
  name,
  path,
  searching,
  draw,
  children,
}: {
  name: string;
  path?: string;
  searching: boolean;
  /** Mudou, a linha é desenhada de novo. */
  draw: string;
  children: ReactNode;
}) {
  const cell = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState<{ w: number; h: number; y: number | null }>({
    w: 0,
    h: 0,
    y: null,
  });

  const measure = useCallback(() => {
    const from = cell.current!.getBoundingClientRect();
    const list = side.current!.firstElementChild!;
    const row = list.querySelector("[aria-checked=true]");
    let y: number | null = null;
    if (row) {
      const r = row.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      // linha rolada para fora da lista: a ponta para na beirada
      y = Math.min(Math.max(r.top + r.height / 2, box.top), box.bottom) - from.top;
    }
    setLine((old) =>
      old.w === from.width && old.h === from.height && old.y === y
        ? old
        : { w: from.width, h: from.height, y },
    );
  }, []);

  useLayoutEffect(measure);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(cell.current!);
    watch.observe(side.current!.firstElementChild!);
    return () => watch.disconnect();
  }, [measure]);

  const { w, h, y } = line;
  const curve = y === null ? "" : `M0 ${h / 2} C ${w * 0.44} ${h / 2} ${w / 2} ${y} ${w} ${y}`;

  return (
    <div className="ig-map">
      <div className="ig-folder">
        <b>{name}</b>
        {path && (
          <span>
            <PathText path={path} />
          </span>
        )}
      </div>
      <div className="ig-line" ref={cell}>
        <svg aria-hidden="true">
          {searching ? (
            <path className="ig-wait" d={`M0 ${h / 2} L ${w} ${h / 2}`} />
          ) : (
            curve && (
              <>
                <path className="ig-base" d={curve} />
                <path className="ig-on" key={draw} d={curve} pathLength={100} />
              </>
            )
          )}
        </svg>
      </div>
      <div className="ig-side" ref={side} onScrollCapture={measure}>
        {children}
      </div>
    </div>
  );
}
