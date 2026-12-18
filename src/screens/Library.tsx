import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, SortDescending } from "@phosphor-icons/react";
import {
  listGames,
  updateGame,
  type GameFilter,
  type SourceKind,
} from "../lib/api";
import { Cover } from "../components/Cover";
import { SourceIcon } from "../components/SourceIcon";
import { Toggle } from "../components/Toggle";
import { Tabs } from "../components/Tabs";
import { AddGameDialog } from "./AddGameDialog";
import { formatCount } from "../lib/format";
const labels = {
  all: "Todos",
  steam: "Steam",
  epic: "Epic",
  gog: "GOG",
  emu: "Emulador",
  folder: "Sem loja",
};
type Tab = keyof typeof labels;
const options = (Object.keys(labels) as Tab[]).map((value) => ({
  value,
  label: (
    <>
      {value !== "all" && <SourceIcon kind={value} />}
      {labels[value]}
    </>
  ),
}));
export function Library() {
  const [tab, setTab] = useState<Tab>("all"),
    [installedOnly, installed] = useState(false),
    [includeHidden, hidden] = useState(false),
    [sort, order] = useState<GameFilter["sort"]>("recent");
  const [params, change] = useSearchParams();
  const client = useQueryClient();
  const filter = {
    source: tab === "all" ? undefined : (tab as SourceKind),
    installedOnly,
    includeHidden,
    sort,
  };
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ["library", filter],
    queryFn: () => listGames(filter),
  });
  const refresh = () => client.invalidateQueries();
  const restore = useMutation({
    mutationFn: (id: number) => updateGame(id, { hidden: false }),
    onSuccess: refresh,
  });
  function close() {
    change({}, { replace: true });
  }
  return (
    <main className="wrap" id="biblioteca">
      <div className="title">
        <h1>Biblioteca</h1>
        {data && (
          <span>
            {formatCount(data.length)} {data.length === 1 ? "jogo" : "jogos"}
          </span>
        )}
      </div>
      <div className="toolbar">
        <Tabs options={options} value={tab} onChange={setTab} />
        <label className="sp pill">
          <SortDescending />
          <select
            aria-label="Ordenação"
            value={sort}
            onChange={(e) => order(e.target.value as GameFilter["sort"])}
          >
            <option value="recent">Recentes</option>
            <option value="name">Nome</option>
            <option value="hours">Horas</option>
            <option value="completion">Conclusão</option>
          </select>
        </label>
        <button
          className="btn acc sm"
          onClick={() => change({ adicionar: "1" })}
        >
          <Plus />
          Adicionar jogo
        </button>
      </div>
      <div className="filters">
        <Toggle
          label="Só instalados"
          checked={installedOnly}
          onChange={installed}
        />
        <Toggle
          label="Mostrar escondidos"
          checked={includeHidden}
          onChange={hidden}
        />
      </div>
      {restore.error && <p role="alert">{String(restore.error)}</p>}
      {isPending ? (
        <p>Carregando jogos…</p>
      ) : error ? (
        <div role="alert">
          {String(error)}{" "}
          <button onClick={() => refetch()}>Tentar de novo</button>
        </div>
      ) : data.length ? (
        <div className="grid">
          {data.map((g) => (
            <div key={g.id}>
              <Cover game={g} onChange={refresh} />
              {g.hidden && (
                <button
                  className="restore"
                  disabled={restore.isPending}
                  onClick={() => restore.mutate(g.id)}
                >
                  Mostrar de novo
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="no-results">
          <h2>
            {tab === "all" && !installedOnly
              ? "Sua biblioteca está vazia"
              : "Nenhum jogo com esses filtros"}
          </h2>
          <button
            className="btn soft"
            onClick={() => {
              if (tab !== "all" || installedOnly) {
                setTab("all");
                installed(false);
              } else change({ adicionar: "1" });
            }}
          >
            {tab !== "all" || installedOnly
              ? "Limpar filtros"
              : "Escolher executável"}
          </button>
        </div>
      )}
      {params.has("adicionar") && (
        <AddGameDialog
          onClose={close}
          onAdded={() => {
            close();
            setTab("all");
            installed(false);
            void refresh();
          }}
        />
      )}
    </main>
  );
}
