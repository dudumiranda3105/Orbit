import { useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Button, CheckCircle, GameController, SkyDialog, UploadSimple } from "../../ui";
import {
  inspectExe,
  identifyGame,
  searchCovers,
  addManualGame,
  pickImage,
  type ExeInspection,
  type IdentifyResult,
  type SteamMatch,
} from "../../lib/services/api";
import { baseName, dirName, IdentifyGame } from "../../components/games/IdentifyGame";
import { media } from "../../lib/utils/media";
import "./AddGameDialog.css";

/** Lugar da capa antes de existir uma: órbitas e estrelas, sem imagem de mentira. */
function EmptyCover({ label }: { label: string }) {
  return (
    <div className="adg-empty">
      <svg className="adg-orbits" viewBox="0 0 200 200" aria-hidden="true">
        <ellipse cx="100" cy="100" rx="88" ry="34" transform="rotate(-24 100 100)" />
        <ellipse cx="100" cy="100" rx="58" ry="22" transform="rotate(-24 100 100)" />
        <path d="M100 84q3 13 16 16q-13 3-16 16q-3-13-16-16q13-3 16-16Z" />
        <circle cx="180" cy="64" r="4" />
        <circle cx="50" cy="122" r="3" />
      </svg>
      <span>{label}</span>
    </div>
  );
}

export function AddGameDialog({
  onAdded,
  onClose,
}: {
  onAdded: (id: number) => void;
  onClose: () => void;
}) {
  const [exe, path] = useState(""),
    [name, rename] = useState(""),
    [covers, setCovers] = useState<string[]>([]),
    [cover, pick] = useState<string | null>(null),
    [emu, found_emu] = useState<ExeInspection["emu"]>(null),
    [dir, folder] = useState(""),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [broken, setBroken] = useState<string[]>([]),
    [sent, setSent] = useState<string | null>(null), // última imagem enviada pela pessoa
    // "searching" e "identify" mostram a Ligação no lugar do formulário
    [view, setView] = useState<"form" | "searching" | "identify">("form"),
    [result, setResult] = useState<IdentifyResult | undefined>(undefined),
    [match, setMatch] = useState<SteamMatch | null>(null), // jogo confirmado na Steam
    [confirming, setConfirming] = useState(false), // mostrando a tela "confirmado"
    [swap, setSwap] = useState(false), // a Ligação abre já em "escolher"
    [file, setFile] = useState(""), // o executável que está sendo identificado
    [ready, setReady] = useState(false), // o executável já respondeu, falta a Steam
    [byHand, setByHand] = useState(false); // a pessoa escolheu o jogo na Ligação
  const inspected = useRef<ExeInspection | null>(null);
  const request = useRef(0);
  // capa que não carrega sai da lista; se era a escolhida, vale a próxima
  const shown = covers.filter((c) => !broken.includes(c));
  const chosen =
    cover && broken.includes(cover)
      ? (covers.slice(covers.indexOf(cover) + 1).find((c) => !broken.includes(c)) ??
        shown[0] ??
        null)
      : cover;
  const drop = (c: string) => {
    if (c === sent) fail("Não consegui abrir essa imagem. Escolha outra.");
    setBroken((list) => (list.includes(c) ? list : [...list, c]));
  };
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    fail("");
    try {
      await action();
    } catch (e) {
      fail(String(e));
    } finally {
      setBusy(false);
    }
  }
  /** Nome e capas como o executável disse, sem jogo da Steam. */
  function fromExe(data: ExeInspection) {
    setMatch(null);
    setByHand(false);
    rename(data.suggestedName);
    setBroken([]);
    setCovers(data.covers);
    pick(data.covers[0] ?? null);
  }
  function fromSteam(found: SteamMatch) {
    const own = inspected.current?.covers ?? [];
    setMatch(found);
    setByHand(false);
    rename(found.name);
    setBroken([]);
    setCovers(Array.from(new Set([found.cover, ...own].filter(Boolean))));
    pick(found.cover || own[0] || null);
  }
  async function choose() {
    const chosenFile = await open({
      multiple: false,
      filters: [{ name: "Executável", extensions: ["exe"] }],
    });
    if (!chosenFile) return;
    void inspect(chosenFile);
  }
  // fora do `run`: dá para fechar enquanto a Steam responde
  async function inspect(target: string) {
    const mine = ++request.current;
    setFile(target);
    setView("searching");
    setReady(false);
    fail("");
    try {
      const inspecting = inspectExe(target);
      // sem a busca, o jogo entra pelo formulário como sempre
      const identifying = identifyGame({ exePath: target }).then(
        (r) => (r?.matches ? r : undefined),
        () => undefined,
      );
      const data = await inspecting;
      if (mine !== request.current) return;
      inspected.current = data;
      path(target);
      found_emu(data.emu);
      folder("");
      setSent(null);
      setResult(undefined);
      setSwap(false);
      setConfirming(false);
      fromExe(data);
      setReady(true);
      const found = await identifying;
      if (mine !== request.current) return;
      setResult(found);
      const sure = found?.status === "certain" ? found.matches[0] : undefined;
      if (sure) fromSteam(sure);
      setView(!found || sure ? "form" : "identify");
    } catch (e) {
      if (mine !== request.current) return;
      setView("form");
      fail(String(e));
    }
  }
  function confirm(found: SteamMatch) {
    // o mesmo jogo: nome e capas ajustados ficam
    if (found.appid !== match?.appid) fromSteam(found);
    setByHand(true);
    setConfirming(true);
  }
  function skip() {
    request.current++; // a busca que ainda estiver no ar já não interessa
    if (match && inspected.current) fromExe(inspected.current);
    setConfirming(false);
    setView("form");
  }
  function identifyAgain() {
    fail("");
    setSwap(!!match);
    // sem resultado guardado, a Ligação busca sozinha
    if (!match && result?.status === "offline") setResult(undefined);
    if (match)
      setResult((old) => ({
        status: "suggestion",
        names: old?.names ?? [],
        matches: [match, ...(old?.matches.filter((m) => m.appid !== match.appid) ?? [])],
      }));
    setConfirming(false);
    setView("identify");
  }
  async function submit() {
    const id = await addManualGame({
      exePath: exe,
      name: name.trim(),
      cover: chosen,
      appid: match?.appid ?? emu?.appid,
      achievementsDir: dir || undefined,
      ...(byHand && { confirmed: true }),
    });
    onAdded(id);
  }
  const target = view === "searching" ? file : exe;
  const gameDir = dirName(target);
  return (
    <SkyDialog labelledBy="add-title" busy={busy} onClose={onClose}>
      {(close) =>
        view !== "form" ? (
          <IdentifyGame
            key={view + target}
            titleId="add-title"
            subject={{ exePath: target }}
            folderName={
              ((view === "identify" || ready) && inspected.current?.suggestedName) ||
              baseName(gameDir)
            }
            folderPath={gameDir}
            waiting={view === "searching"}
            initial={view === "identify" ? result : undefined}
            choose={swap}
            busy={busy}
            error={error}
            confirmed={confirming ? match : null}
            onChange={() => {
              setConfirming(false);
              fail("");
            }}
            confirmedActions={
              <>
                <Button variant="accent" disabled={busy} onClick={() => void run(submit)}>
                  {busy ? "Aguarde…" : "Adicionar à biblioteca"}
                </Button>
                <button
                  type="button"
                  className="ig-link adg-adjust"
                  disabled={busy}
                  onClick={() => {
                    fail("");
                    setView("form");
                  }}
                >
                  Ajustar nome e capa
                </button>
              </>
            }
            skipLabel="Adicionar sem identificar"
            onConfirm={confirm}
            onSkip={view === "identify" || ready ? skip : undefined}
          />
        ) : (
        <div className="sky-grid">
          <div className="sky-left adg-preview">
            {chosen ? (
              <img
                key={chosen}
                className="adg-cover"
                src={media(chosen)}
                alt=""
                decoding="async"
                onError={() => drop(chosen)}
              />
            ) : exe ? (
              <div className="adg-empty">
                <GameController size={48} />
                <span>Sem capa</span>
              </div>
            ) : (
              <EmptyCover label="A capa aparece aqui" />
            )}
            {exe && <b>{name.trim() || "Sem nome"}</b>}
          </div>
          <form
            className="sky-right"
            onSubmit={(e) => {
              e.preventDefault();
              if (exe && name.trim()) void run(submit);
            }}
          >
            <h2 id="add-title">Adicionar jogo sem loja</h2>
            <p className="adg-intro">
              Escolha o executável. O Orbit procura o nome, a capa e as conquistas do
              jogo.
            </p>
            {exe && (
              <div className="adg-known">
                {match && <span>Reconhecido na Steam: {match.name}</span>}
                <button
                  type="button"
                  className="ig-link"
                  disabled={busy}
                  aria-label={match ? "Trocar o jogo reconhecido" : undefined}
                  onClick={identifyAgain}
                >
                  {match ? "Trocar" : "Identificar o jogo"}
                </button>
              </div>
            )}
            <fieldset disabled={busy} className="sky-body">
              <ol className="adg-steps">
                <li>
                  <i aria-hidden="true" />
                  <h3>Executável</h3>
                  <div className="adg-row">
                    {exe && (
                      <span className="adg-path" title={exe}>
                        {exe}
                      </span>
                    )}
                    <Button size="sm" onClick={() => run(choose)}>
                      {exe ? "Trocar" : "Escolher executável"}
                    </Button>
                  </div>
                </li>
                {exe && (
                  <>
                    <li>
                      <i aria-hidden="true" />
                      <h3>Nome e capa</h3>
                      <div className="adg-row">
                        <input
                          className="sky-input"
                          aria-label="Nome do jogo"
                          value={name}
                          onChange={(e) => rename(e.target.value)}
                          required
                        />
                        <Button
                          size="sm"
                          disabled={!name.trim()}
                          onClick={() =>
                            run(async () => {
                              const results = await searchCovers(name.trim());
                              if (!results.length) {
                                fail(
                                  "Nenhuma capa encontrada. Você pode enviar uma imagem.",
                                );
                                return;
                              }
                              const good = covers.filter((c) => !broken.includes(c));
                              setBroken([]);
                              setCovers(Array.from(new Set([...results, ...good])));
                              pick(results[0]);
                            })
                          }
                        >
                          Buscar capas
                        </Button>
                      </div>
                      <div className="adg-covers">
                        {shown.map((c, i) => (
                          <button
                            type="button"
                            key={c}
                            aria-label={"Capa " + (i + 1)}
                            aria-pressed={chosen === c}
                            onClick={() => pick(chosen === c ? null : c)}
                          >
                            <img
                              src={media(c)}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              onError={() => drop(c)}
                            />
                          </button>
                        ))}
                        <button
                          type="button"
                          className="adg-upload"
                          onClick={() =>
                            run(async () => {
                              const img = await pickImage("cover");
                              if (img) {
                                setSent(img);
                                setBroken((list) => list.filter((c) => c !== img));
                                setCovers(Array.from(new Set([img, ...covers])));
                                pick(img);
                              }
                            })
                          }
                        >
                          <UploadSimple size={22} />
                          Enviar
                        </button>
                      </div>
                    </li>
                    <li>
                      <i aria-hidden="true" />
                      <h3>Conquistas</h3>
                      {emu ? (
                        <div className="adg-found">
                          <CheckCircle size={22} />
                          <b>
                            Encontramos conquistas do {emu.emulator}, {emu.count}{" "}
                            conquistas
                          </b>
                        </div>
                      ) : (
                        <p>Nenhuma conquista encontrada</p>
                      )}
                      {dir && <p className="adg-path">{dir}</p>}
                      <Button
                        size="sm"
                        onClick={() =>
                          run(async () => {
                            const selected = await open({
                              directory: true,
                              multiple: false,
                            });
                            if (selected) folder(selected);
                          })
                        }
                      >
                        Escolher a pasta na mão
                      </Button>
                    </li>
                  </>
                )}
              </ol>
            </fieldset>
            {error && (
              <p role="alert" className="sky-error">
                {error}
              </p>
            )}
            <div className="sky-foot">
              <Button onClick={close} disabled={busy}>
                Cancelar
              </Button>
              <Button type="submit" variant="accent" disabled={busy || !exe || !name.trim()}>
                {busy ? "Aguarde…" : "Adicionar à biblioteca"}
              </Button>
            </div>
          </form>
        </div>
        )
      }
    </SkyDialog>
  );
}
