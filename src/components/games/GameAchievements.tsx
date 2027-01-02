import { useEffect, useRef, useState } from "react";
import type { AchievementView, GameDetail } from "../../lib/services/api";
import { formatPct, formatShortDate, unlockOrigin } from "../../lib/utils/format";
import { CustomSelect, Eye, EyeSlash, GlideMarker, MagnifyingGlass } from "../../ui";
import { prefersReducedMotion } from "../../ui/foundation/motion";
import { AchievementIcon } from "../achievements/AchievementIcon";
import { dayKey } from "./gameClimbMath";
import { SourceIcon } from "../shared/SourceIcon";
import "./GameAchievements.css";

export type AchTab = "all" | "unlocked" | "locked";
export interface AchFilters {
  tab: AchTab;
  query: string;
}
export const NO_FILTERS: AchFilters = { tab: "all", query: "" };
/** O dia pedido na Subida; `seq` faz o mesmo dia acender de novo. */
export interface DayFlash {
  day: string;
  seq: number;
  /** Pedido feito pelo teclado: o foco vai junto. */
  focus: boolean;
}

type Sort = "recent" | "rarity" | "name";
const SPOILERS = "orbit.achievements.hideSpoilers";

function sorted(list: AchievementView[], sort: Sort, locked: boolean) {
  const byName = (a: AchievementView, b: AchievementView) => a.name.localeCompare(b.name, "pt-BR");
  return [...list].sort((a, b) => {
    if (sort === "name") return byName(a, b);
    if (sort === "rarity") return (a.globalPct || 101) - (b.globalPct || 101) || byName(a, b);
    if (locked) return (b.globalPct || -1) - (a.globalPct || -1) || byName(a, b);
    return b.unlockedAt! - a.unlockedAt! || byName(a, b);
  });
}

function Row({ a, hide, origin }: { a: AchievementView; hide: boolean; origin: boolean }) {
  const [revealed, setRevealed] = useState(false);
  const locked = a.unlockedAt === null;
  const from = origin && !locked && a.origin ? unlockOrigin(a) : null;
  return (
    <li
      className={"gd-row" + (locked ? " gd-locked" : "") + (locked && !a.iconGray ? " gd-dim" : "")}
      data-day={a.unlockedAt ? dayKey(a.unlockedAt) : undefined}
    >
      <AchievementIcon a={{ icon: locked ? a.iconGray || a.icon : a.icon }} size={54} />
      <div>
        <b>{a.name}</b>
        {locked && (hide || a.hidden) && !revealed && a.description ? (
          <p>
            <i>{a.hidden ? "Conquista secreta" : "Descrição escondida"}</i>
            <button type="button" onClick={() => setRevealed(true)}>
              Revelar
            </button>
          </p>
        ) : (
          a.description && <p title={a.description}>{a.description}</p>
        )}
        {from && (
          <small className="gd-origin">
            <span aria-hidden="true">
              <SourceIcon kind={a.origin!} size={13} />
            </span>
            <span>
              <span>{from.text}</span>
              {from.before && <span>{from.before}</span>}
            </span>
          </small>
        )}
      </div>
      <span className="gd-meta">
        {!!a.globalPct && <strong>{formatPct(a.globalPct)}</strong>}
        <span>{locked ? "falta" : a.unlockedAt ? formatShortDate(a.unlockedAt) : "conquistada"}</span>
      </span>
    </li>
  );
}

export function GameAchievements({
  game: g,
  filters,
  onFilters,
  flash,
}: {
  game: GameDetail;
  filters: AchFilters;
  onFilters: (filters: AchFilters) => void;
  flash: DayFlash | null;
}) {
  const root = useRef<HTMLElement>(null);
  const [sort, setSort] = useState<Sort>("recent");
  const [hide, setHide] = useState(() => localStorage.getItem(SPOILERS) === "1");
  const { tab, query } = filters;

  useEffect(() => {
    if (!flash) return;
    root.current!.querySelectorAll("[data-flash]").forEach((el) => el.removeAttribute("data-flash"));
    const rows = root.current!.querySelectorAll<HTMLElement>(`[data-day="${flash.day}"]`);
    rows[0]?.scrollIntoView?.({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    rows.forEach((el) => {
      void el.offsetWidth; // reinicia a animação
      el.setAttribute("data-flash", "");
    });
    if (flash.focus && rows[0]) {
      rows[0].tabIndex = -1;
      rows[0].focus({ preventScroll: true });
    }
  }, [flash]);

  const all = g.achievements;
  const unlocked = all.filter((a) => a.unlockedAt !== null);
  const locked = all.filter((a) => a.unlockedAt === null);
  const q = query.trim().toLowerCase();
  // A descrição de secreta que falta fica fora da busca, senão dá para descobrir o texto.
  const match = (a: AchievementView) =>
    (a.hidden && a.unlockedAt === null ? a.name : `${a.name} ${a.description}`)
      .toLowerCase()
      .includes(q);
  const missing = tab === "unlocked" ? [] : sorted(locked.filter(match), sort, true);
  const done = tab === "locked" ? [] : sorted(unlocked.filter(match), sort, false);
  // Steam e Steam Família são a mesma loja
  const severalSources =
    new Set(g.sources.map((s) => (s === "steam_family" ? "steam" : s))).size > 1;
  // Jogo de fora das lojas, já aberto, sem nenhum save lido: nada vai aparecer como ganho.
  const noRecord =
    all.length > 0 &&
    !unlocked.length &&
    (g.minutes > 0 || g.lastPlayed !== null) &&
    !g.sources.some((s) => ["steam", "steam_family", "epic", "gog", "emu", "retro"].includes(s));
  const rows = (list: AchievementView[]) => (
    <ul className="gd-rows">
      {list.map((a) => (
        <Row key={a.id} a={a} hide={hide} origin={severalSources || a.origin === "emu"} />
      ))}
    </ul>
  );
  const tabs: [AchTab, string, number][] = [
    ["all", "Todas", all.length],
    ["unlocked", "Conquistadas", unlocked.length],
    ["locked", "Faltam", locked.length],
  ];

  return (
    <section className="gd-ach" ref={root}>
      <h2>Conquistas</h2>
      {g.epicNotice ? (
        <p className="gd-note">Conquistas da Epic ainda não são lidas</p>
      ) : !all.length ? (
        <p className="gd-note">Este jogo não tem conquistas.</p>
      ) : (
        <>
          {noRecord && (
            <p className="gd-note">
              Esta versão do jogo não registra conquistas que o Orbit consiga ler.
            </p>
          )}
          <div className="gd-toolbar">
            <div className="gd-tabs" role="group" aria-label="Filtrar conquistas">
              {tabs.map(([key, label, total]) => (
                <button
                  type="button"
                  key={key}
                  aria-pressed={tab === key}
                  onClick={() => onFilters({ ...filters, tab: key })}
                >
                  {label}
                  <small>{total}</small>
                </button>
              ))}
              <GlideMarker active={tab} line />
            </div>
            <label className="gd-search">
              <MagnifyingGlass size={17} aria-hidden="true" />
              <input
                type="search"
                aria-label="Buscar conquista"
                placeholder="Buscar conquista"
                value={query}
                onChange={(e) => onFilters({ ...filters, query: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="gd-spoiler"
              aria-pressed={hide}
              title="Esconder a descrição das conquistas que faltam"
              onClick={() => {
                setHide(!hide);
                localStorage.setItem(SPOILERS, hide ? "0" : "1");
              }}
            >
              {hide ? <EyeSlash size={17} /> : <Eye size={17} />}
              Sem spoiler
            </button>
            <CustomSelect
              ariaLabel="Ordenar conquistas"
              value={sort}
              onChange={setSort}
              options={[
                { value: "recent", label: "Mais recentes" },
                { value: "rarity", label: "Mais raras" },
                { value: "name", label: "Nome" },
              ]}
            />
          </div>
          {missing.length > 0 && (
            <>
              <h3>{missing.length === 1 ? "Falta 1" : `Faltam ${missing.length}`}</h3>
              {rows(missing)}
            </>
          )}
          {done.length > 0 && (
            <>
              <h3>{done.length === 1 ? "1 conquistada" : `${done.length} conquistadas`}</h3>
              {rows(done)}
            </>
          )}
          {!missing.length && !done.length && (
            <div className="gd-note">
              <p>Nenhuma conquista encontrada.</p>
              <button type="button" onClick={() => onFilters(NO_FILTERS)}>
                Limpar filtros
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
