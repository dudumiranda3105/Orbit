import { Button, Folder as FolderIcon, FolderPlus, Toggle, Trash, Trophy } from "../../ui";
import type { Folder, OrbitGamesSuggestion } from "../../lib/services/api";
import { Row, Section, type SectionId } from "./parts";

const GROUPS = [
  {
    kind: "games",
    title: "Jogos",
    desc: "Jogos fora das lojas entram na Biblioteca.",
    add: "Adicionar pasta de jogos",
    empty: "Nenhuma pasta de jogos configurada.",
    Icon: FolderIcon,
  },
  {
    kind: "achievements",
    title: "Conquistas de jogos sem loja",
    desc: "O Orbit acha sozinho as pastas mais comuns e avisa na hora em que uma conquista é ganha.",
    add: "Adicionar pasta de conquistas",
    empty: "Nenhuma pasta de conquistas configurada.",
    Icon: Trophy,
  },
] as const;

export function Pastas({
  active,
  folders,
  orbit,
  orbitFailed,
  checkingOrbit,
  creating,
  onCreateOrbit,
  onPickOrbitParent,
  onPick,
  onToggle,
  onRemove,
}: {
  active: SectionId;
  folders: Folder[];
  orbit?: OrbitGamesSuggestion;
  orbitFailed: boolean;
  checkingOrbit: boolean;
  creating: boolean;
  onCreateOrbit: () => void;
  onPickOrbitParent: () => void;
  onPick: (kind: Folder["kind"]) => void;
  onToggle: (id: number, enabled: boolean) => void;
  onRemove: (folder: Folder) => void;
}) {
  return (
    <Section id="pastas" active={active} title="Pastas" intro="Onde o Orbit procura jogos e arquivos de conquista.">
      {GROUPS.map(({ kind, title, desc, add, empty, Icon }) => {
        const list = folders.filter((f) => f.kind === kind);
        return (
          <div className="so-group" key={kind}>
            <div className="so-group-head">
              <div>
                <h3>{title}</h3>
                <p>{desc}</p>
              </div>
              <Button size="sm" aria-label={add} onClick={() => onPick(kind)}>
                <FolderPlus size={17} />
                Adicionar
              </Button>
            </div>
            {kind === "games" && orbitFailed && (
              <p className="so-mute so-empty">Não foi possível ver onde criar a OrbitGames.</p>
            )}
            {kind === "games" && orbit && !orbit.current && (
              <Row
                icon={<Icon size={24} />}
                title="OrbitGames"
                desc={
                  <>
                    <span>
                      Crie uma pasta para seus jogos sem loja. O que você colocar nela aparece na Biblioteca.
                    </span>
                    <br />
                    <span>{orbit.path}</span>
                  </>
                }
                below={
                  orbit.oneDrive && (
                    <p className="so-mute">
                      Esta pasta é copiada para o OneDrive. Prefira outro local para não enviar os jogos para a
                      nuvem.
                    </p>
                  )
                }
              >
                <Button size="sm" disabled={creating || checkingOrbit} onClick={onCreateOrbit}>
                  {creating ? "Criando…" : "Criar OrbitGames"}
                </Button>
                <Button size="sm" disabled={creating} onClick={onPickOrbitParent}>
                  Outro local
                </Button>
              </Row>
            )}
            {list.length === 0 && <p className="so-mute so-empty">{empty}</p>}
            {list.map((f) => {
              const isOrbit = f.path === orbit?.current && f.kind === "games";
              return (
              <Row
                key={f.id}
                icon={<Icon size={24} />}
                title={isOrbit ? "OrbitGames" : f.path}
                desc={
                  isOrbit ? (
                    <>
                      <span>{f.path}</span>
                      <br />
                      <span>{f.summary}</span>
                    </>
                  ) : f.auto ? (
                    <>
                      <span>Encontrada automaticamente</span>
                      <br />
                      <span>{f.summary}</span>
                    </>
                  ) : (
                    f.summary
                  )
                }
              >
                <Button
                  size="sm"
                  variant="danger"
                  iconOnly
                  aria-label={`Remover ${f.path}`}
                  onClick={() => onRemove(f)}
                >
                  <Trash size={16} />
                </Button>
                <Toggle
                  label={`Ativar pasta ${f.path}`}
                  hideLabel
                  checked={f.enabled}
                  onChange={(enabled) => onToggle(f.id, enabled)}
                />
              </Row>
              );
            })}
          </div>
        );
      })}
    </Section>
  );
}
