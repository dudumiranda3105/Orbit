import { Button, FolderPlus } from "../../ui";
import { PathText } from "../../components/shared/PathText";
import type { OrbitGamesSuggestion } from "../../lib/services/api";

export function GamesStep({ suggestion, folder, disabled, onOther }: {
  suggestion: OrbitGamesSuggestion | null;
  folder: string | null;
  disabled: boolean;
  onOther: () => void;
}) {
  return (
    <>
      <div className="auth-games">
        <span>
          <FolderPlus size={24} />
        </span>
        <div>
          <b>{folder ? "Sua pasta OrbitGames já está pronta" : "Criar a pasta OrbitGames"}</b>
          <small>
            <PathText path={folder ?? suggestion?.path ?? ""} />
          </small>
        </div>
        {!folder && (
          <Button size="sm" disabled={disabled} onClick={onOther}>
            Outro local
          </Button>
        )}
      </div>
      {!folder && suggestion?.oneDrive && (
        <p className="auth-warn">
          Esta pasta é copiada para o OneDrive. Prefira outro local para não enviar os jogos para a nuvem.
        </p>
      )}
    </>
  );
}
