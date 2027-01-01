import { createPortal } from "react-dom";
import { ArrowsClockwise, Check, WarningCircle, X } from "../../ui";
import type { SyncProgress } from "../../lib/services/api";

const PHASE_LABELS: Record<SyncProgress["phase"], string> = {
  steam: "Sincronizando a Steam",
  stores: "Lendo lojas instaladas",
  folders: "Verificando pastas locais",
  retro: "Buscando no RetroAchievements",
  idle: "",
};

/** Andamento, resultado e erro flutuando no rodapé da janela. */
export function SyncBar({
  progress,
  message,
  error,
  onCloseError,
}: {
  progress: SyncProgress | null;
  message: string;
  error: string;
  onCloseError: () => void;
}) {
  const ratio =
    progress && progress.total > 0
      ? Math.min(1, progress.done / progress.total)
      : undefined;
  const problem = progress?.error || error;
  // No body: a animação de entrada da página prenderia o `fixed` dentro dela.
  return createPortal(
    <div className="so-float">
      {progress ? (
        <div className="so-bar" role="status">
          <span className="so-bar-icon">
            <ArrowsClockwise size={18} />
          </span>
          <div>
            <b>{PHASE_LABELS[progress.phase]}</b>
            {ratio !== undefined && (
              <span>
                {progress.done} de {progress.total}
              </span>
            )}
          </div>
          <i
            role="progressbar"
            aria-label={PHASE_LABELS[progress.phase]}
            aria-valuenow={ratio === undefined ? undefined : Math.round(ratio * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            className={ratio === undefined ? "so-bar-busy" : undefined}
            style={ratio === undefined ? undefined : { transform: `scaleX(${Math.max(0.02, ratio)})` }}
          />
        </div>
      ) : message ? (
        <div className="so-bar" role="status">
          <span className="so-bar-icon">
            <Check size={17} weight="bold" />
          </span>
          <div>
            <b>{message}</b>
          </div>
        </div>
      ) : null}
      {problem && (
        <div className="so-bar so-bar-error">
          <span className="so-bar-icon">
            <WarningCircle size={18} />
          </span>
          <div role="alert">
            <b>{problem}</b>
          </div>
          <button type="button" className="so-bar-close" aria-label="Fechar aviso" onClick={onCloseError}>
            <X size={16} />
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}
