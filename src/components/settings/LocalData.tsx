import { useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { Database, DownloadSimple, FolderOpen, UploadSimple } from "@phosphor-icons/react";
import { Button } from "../../ui";
import { ConfirmDialog } from "../shared/ConfirmDialog";
import { Row, Section, type SectionId } from "./parts";

const filters = [{ name: "Banco do Orbit", extensions: ["db", "sqlite", "sqlite3"] }];

export function LocalData({ active }: { active: SectionId }) {
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section id="dados" active={active} title="Dados locais">
      <Row icon={<FolderOpen size={24} />} title="Cópias automáticas"
        desc="O Orbit guarda uma cópia do banco nesta pasta antes de migrar ou restaurar.">
        <Button size="sm" disabled={busy || !isTauri()} onClick={() => void run(
          () => invoke("open_backup_folder"),
        )}>Abrir pasta de backups</Button>
      </Row>
      <Row icon={<DownloadSimple size={24} />} title="Exportar backup"
        desc="Salva a biblioteca, as conquistas, o histórico de sessões e as preferências em um arquivo. Imagens e credenciais são armazenadas à parte.">
        <Button size="sm" disabled={busy || !isTauri()} onClick={() => void run(async () => {
          const date = new Date().toISOString().slice(0, 10);
          const path = await save({ title: "Salvar backup do Orbit", defaultPath: `orbit-backup-${date}.db`, filters });
          if (!path) return;
          await invoke("export_database", { path });
          setNotice("Backup exportado.");
        })}>Exportar</Button>
      </Row>
      <Row icon={<UploadSimple size={24} />} title="Restaurar backup"
        desc="Escolha uma cópia do banco. O Orbit vai reiniciar para substituir os dados locais pelos dados dessa cópia.">
        <Button size="sm" disabled={busy || !isTauri()} onClick={() => void run(async () => {
          const path = await open({ title: "Escolher backup do Orbit", multiple: false, filters });
          if (typeof path === "string") setSource(path);
        })}>Escolher arquivo</Button>
      </Row>
      {notice && <p role="status">{notice}</p>}
      {error && <p className="so-err" role="alert">{error}</p>}
      {source && (
        <ConfirmDialog title="Restaurar estes dados?"
          text="O Orbit vai criar um backup dos dados atuais e reiniciar para abrir a cópia escolhida."
          confirmLabel="Restaurar e reiniciar" icon={<Database size={30} />} busy={busy}
          onClose={() => setSource(null)} onConfirm={() => void run(async () => {
            try {
              await invoke("restore_database", { path: source });
            } finally {
              setSource(null);
            }
          })} />
      )}
    </Section>
  );
}
