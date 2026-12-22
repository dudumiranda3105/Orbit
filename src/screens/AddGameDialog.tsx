import { useEffect, useState, useRef } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Check, CheckCircle, UploadSimple, X } from "../components/OrbitActionIcons";
import {
  inspectExe,
  searchCovers,
  addManualGame,
  pickImage,
  type ExeInspection,
} from "../lib/api";
import { background } from "../lib/media";
export function AddGameDialog({
  onAdded,
  onClose,
}: {
  onAdded: (id: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [exe, path] = useState(""),
    [name, rename] = useState(""),
    [covers, setCovers] = useState<string[]>([]),
    [cover, pick] = useState<string | null>(null),
    [emu, found] = useState<ExeInspection["emu"]>(null),
    [dir, folder] = useState(""),
    [busy, setBusy] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    const d = dialog.current!;
    if (d.showModal) d.showModal();
    else d.open = true;
    return () => d.close?.();
  }, []);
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
  async function choose() {
    const file = await open({
      multiple: false,
      filters: [{ name: "Executável", extensions: ["exe"] }],
    });
    if (!file) return;
    const result = await inspectExe(file);
    path(file);
    rename(result.suggestedName);
    setCovers(result.covers);
    pick(result.covers[0] ?? null);
    found(result.emu);
    folder("");
  }
  async function submit() {
    const id = await addManualGame({
      exePath: exe,
      name: name.trim(),
      cover,
      appid: emu?.appid,
      achievementsDir: dir || undefined,
    });
    onAdded(id);
  }
  return (
    <dialog
      ref={dialog}
      id="add"
      className="dlg"
      aria-labelledby="add-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current && !busy) {
          const r = dialog.current.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            onClose();
        }
      }}
    >
      <button
        className="dismiss"
        aria-label="Fechar"
        onClick={onClose}
        disabled={busy}
      >
        <X />
      </button>
      <h2 id="add-title">Adicionar jogo sem loja</h2>
      <p>
        Escolha o executável. O Orbit procura o nome, a capa e as conquistas do
        jogo.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (exe && name.trim()) void run(submit);
        }}
      >
        <fieldset disabled={busy}>
          <div className="step">
            <div className={"n" + (exe ? " ok" : "")}>
              {exe ? <Check /> : 1}
            </div>
            <div>
              <h4>Executável</h4>
              <div className="file">
                {exe && (
                  <div className="path" title={exe}>
                    {exe}
                  </div>
                )}
                <button
                  type="button"
                  className="btn soft sm"
                  onClick={() => run(choose)}
                >
                  {exe ? "Trocar" : "Escolher executável"}
                </button>
              </div>
            </div>
          </div>
          {exe && (
            <>
              <div className="step">
                <div className="n">2</div>
                <div>
                  <h4>Nome e capa</h4>
                  <div className="file">
                    <div className="field">
                      <input
                        aria-label="Nome do jogo"
                        value={name}
                        onChange={(e) => rename(e.target.value)}
                        required
                      />
                    </div>
                    <button
                      type="button"
                      className="btn soft sm"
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
                          setCovers(
                            Array.from(new Set([...results, ...covers])),
                          );
                          pick(results[0]);
                        })
                      }
                    >
                      Buscar capas
                    </button>
                  </div>
                  <div className="covers">
                    {covers.map((c, i) => (
                      <button
                        type="button"
                        key={c}
                        aria-label={"Capa " + (i + 1)}
                        aria-pressed={cover === c}
                        className={"art" + (cover === c ? " pick" : "")}
                        style={background(c)}
                        onClick={() => pick(cover === c ? null : c)}
                      />
                    ))}
                    <button
                      type="button"
                      className="art empty"
                      onClick={() =>
                        run(async () => {
                          const img = await pickImage("cover");
                          if (img) {
                            setCovers(Array.from(new Set([img, ...covers])));
                            pick(img);
                          }
                        })
                      }
                    >
                      <span>
                        <UploadSimple size={22} />
                        Enviar
                      </span>
                    </button>
                  </div>
                </div>
              </div>
              <div className="step">
                <div className="n">3</div>
                <div>
                  <h4>Conquistas</h4>
                  {emu ? (
                    <div className="found">
                      <CheckCircle size={22} color="#22c55e" weight="fill" />
                      <b>
                        Encontramos conquistas do {emu.emulator}, {emu.count}{" "}
                        conquistas
                      </b>
                    </div>
                  ) : (
                    <p>Nenhuma conquista encontrada</p>
                  )}
                  {dir && <p className="path">{dir}</p>}
                  <button
                    className="manual"
                    type="button"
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
                  </button>
                </div>
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="actions">
            <button type="button" className="btn soft sm" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn acc sm" disabled={!exe || !name.trim()}>
              {busy ? "Aguarde…" : "Adicionar à biblioteca"}
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
