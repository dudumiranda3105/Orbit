import { useEffect, useRef, useState, type ReactNode } from "react";
import type { GameFilter, SourceKind } from "../../lib/services/api";
import { formatCount } from "../../lib/utils/format";
import { DownloadSimple, EventHorizon, Eye, GlideMarker, SortDescending, Trophy } from "../../ui";
import { SourceIcon } from "../shared/SourceIcon";
import "./LibraryFilters.css";

const storeLabels = {
  all: "Todas",
  steam: "Steam",
  retro: "Emulador",
  folder: "Sem loja",
};
export type Tab = keyof typeof storeLabels;

export type ProgressFilter = "all" | "never" | "in_progress" | "complete";

const phases: [ProgressFilter, string][] = [
  ["all", "Todos"],
  ["in_progress", "Em andamento"],
  ["complete", "Órbita fechada"],
  ["never", "Nunca jogados"],
];

const originOptions = [
  ["all", "Toda a Steam"],
  ["own", "Minha conta"],
  ["family", "Família"],
  ["history", "Histórico local"],
];

const sortOptions = [
  ["recent", "Recentes"],
  ["name", "Nome"],
  ["hours", "Horas"],
  ["completion", "Conclusão"],
] as const;

/** Fase da lua de cada filtro de progresso. */
function Moon({ phase }: { phase: ProgressFilter }) {
  return (
    <svg className="lf-moon" viewBox="0 0 40 40" aria-hidden="true">
      {phase === "all" ? (
        <>
          <circle className="lf-lit" cx="20" cy="20" r="8.5" />
          <ellipse className="lf-orbit" cx="20" cy="20" rx="16" ry="5" transform="rotate(-18 20 20)" />
          {/* metade de baixo do planeta na frente do anel */}
          <path className="lf-lit" d="M12.1 23.2A8.5 8.5 0 0 0 28.4 18.6L20 21.5Z" />
        </>
      ) : (
        <>
          <circle className="lf-dark" cx="20" cy="20" r="12" />
          {phase === "in_progress" && <path className="lf-lit" d="M20 8a12 12 0 0 1 0 24Z" />}
          {phase === "complete" && <circle className="lf-lit" cx="20" cy="20" r="12" />}
          {phase !== "never" && (
            <g className="lf-crater">
              <circle cx="25" cy="16" r="2.3" />
              <circle cx="23.4" cy="25" r="1.5" />
              {phase === "complete" && <circle cx="14.6" cy="21" r="2" />}
            </g>
          )}
        </>
      )}
    </svg>
  );
}

function Chip({
  label,
  icon,
  checked,
  onChange,
}: {
  label: string;
  icon: ReactNode;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="lf-chip"
      aria-pressed={checked}
      aria-label={label}
      title={label}
      onClick={() => onChange(!checked)}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function SortControl({
  value,
  onChange,
}: {
  value: GameFilter["sort"];
  onChange: (value: GameFilter["sort"]) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  const label = sortOptions.find(([option]) => option === value)?.[1];
  return (
    <div
      className={"lf-sort" + (open ? " open" : "")}
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          dismiss();
          return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        if (!open) return setOpen(true);
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
        const index = items.findIndex((item) => item === document.activeElement);
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = (index + step + items.length) % items.length;
        items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : next]?.focus();
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="lf-ghost"
        aria-label="Ordenação"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <SortDescending size={16} aria-hidden="true" />
        <span>{label}</span>
        <svg className="lf-i lf-caret" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {/* fica no DOM para abrir e fechar com transição */}
      <div className="lf-menu" role="menu" aria-label="Ordenação" aria-hidden={!open} inert={!open}>
        {sortOptions.map(([option, text]) => (
          <button
            type="button"
            key={option}
            role="menuitemradio"
            tabIndex={-1}
            aria-checked={option === value}
            onClick={() => {
              onChange(option);
              dismiss();
            }}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export function LibraryFilters(props: {
  tab: Tab;
  onTab: (tab: Tab) => void;
  steamOrigin: GameFilter["steamOrigin"] | undefined;
  onOrigin: (origin: GameFilter["steamOrigin"] | undefined) => void;
  progress: ProgressFilter;
  onProgress: (progress: ProgressFilter) => void;
  /** Jogos por fase; ausente enquanto os dados não chegam. */
  counts?: Record<ProgressFilter, number>;
  query: string;
  onQuery: (query: string) => void;
  sort: GameFilter["sort"];
  onSort: (sort: GameFilter["sort"]) => void;
  compact: boolean;
  onCompact: (compact: boolean) => void;
  installedOnly: boolean;
  onInstalledOnly: (value: boolean) => void;
  withAchievements: boolean;
  onWithAchievements: (value: boolean) => void;
  includeHidden: boolean;
  onIncludeHidden: (value: boolean) => void;
}) {
  const origin = props.steamOrigin ?? "all";
  const steam = props.tab === "steam";
  return (
    <section className="lf-panel" aria-label="Filtros da biblioteca">
      <div className="lf-moons" role="group" aria-label="Filtrar por progresso">
        {phases.map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-pressed={props.progress === value}
            onClick={() => props.onProgress(value)}
          >
            <i>
              <svg className="lf-ring" viewBox="0 0 58 58" aria-hidden="true">
                <circle cx="29" cy="29" r="27.875" pathLength="1" />
              </svg>
              <Moon phase={value} />
            </i>
            <b>{label}</b>
            <small>{props.counts && formatCount(props.counts[value])}</small>
          </button>
        ))}
      </div>

      <div className="lf-bar">
        <div className="lf-stores" role="group" aria-label="Loja">
          {(Object.keys(storeLabels) as Tab[]).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={props.tab === value}
              aria-label={storeLabels[value]}
              title={storeLabels[value]}
              onClick={() => props.onTab(value)}
            >
              {value === "all" ? (
                <EventHorizon size={19} />
              ) : (
                <SourceIcon kind={value as SourceKind} size={19} />
              )}
              {/* o nome só abre na loja ativa */}
              <span>
                <em>{storeLabels[value]}</em>
              </span>
            </button>
          ))}
        </div>
        <div className="lf-chips">
          <Chip
            label="Instalados"
            icon={<DownloadSimple size={16} />}
            checked={props.installedOnly}
            onChange={props.onInstalledOnly}
          />
          <Chip
            label="Com conquistas"
            icon={<Trophy size={16} />}
            checked={props.withAchievements}
            onChange={props.onWithAchievements}
          />
          <Chip
            label="Escondidos"
            icon={<Eye size={16} />}
            checked={props.includeHidden}
            onChange={props.onIncludeHidden}
          />
        </div>
        <span className="lf-sp" />
        <label className="lf-search">
          <svg className="lf-i" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" />
            <path d="m10.5 10.5 3.5 3.5" />
          </svg>
          <input
            type="search"
            aria-label="Filtrar jogos por nome"
            placeholder="Buscar jogo"
            value={props.query}
            onChange={(e) => props.onQuery(e.target.value)}
          />
        </label>
        <SortControl value={props.sort} onChange={props.onSort} />
        <div className="lf-dens" role="group" aria-label="Tamanho das capas">
          <GlideMarker active={props.compact} variant="solid" />
          <button
            type="button"
            aria-label="Capas grandes"
            title="Capas grandes"
            aria-pressed={!props.compact}
            onClick={() => props.onCompact(false)}
          >
            <svg className="lf-dots" viewBox="0 0 16 16" aria-hidden="true">
              {[[2, 2], [9, 2], [2, 9], [9, 9]].map(([x, y]) => (
                <rect key={`${x}-${y}`} x={x} y={y} width="5" height="5" rx="1.4" />
              ))}
            </svg>
          </button>
          <button
            type="button"
            aria-label="Grade compacta"
            title="Grade compacta"
            aria-pressed={props.compact}
            onClick={() => props.onCompact(true)}
          >
            <svg className="lf-dots" viewBox="0 0 16 16" aria-hidden="true">
              {[2, 6.7, 11.4].flatMap((x) =>
                [2, 6.7, 11.4].map((y) => (
                  <rect key={`${x}-${y}`} x={x} y={y} width="2.9" height="2.9" rx=".9" />
                )),
              )}
            </svg>
          </button>
        </div>
      </div>

      <div className={"lf-fold" + (steam ? " on" : "")} aria-hidden={!steam} inert={!steam}>
        <div>
          <div className="lf-phases" role="group" aria-label="Origem na Steam">
            <GlideMarker active={origin} />
            {originOptions.map(([value, label]) => (
              <button
                type="button"
                key={value}
                className="lf-phase"
                aria-pressed={origin === value}
                onClick={() =>
                  props.onOrigin(value === "all" ? undefined : (value as GameFilter["steamOrigin"]))
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
