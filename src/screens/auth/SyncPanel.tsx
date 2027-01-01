import { useEffect, useState } from "react";
import { Button } from "../../ui";
import type { SyncProgress } from "../../lib/services/api";
import { ErrorLine } from "./fields";

export const PHASE_TEXT: Record<SyncProgress["phase"], string> = {
  stores: "Procurando jogos instalados",
  folders: "Lendo suas pastas",
  steam: "Trazendo horas e conquistas da Steam",
  retro: "Buscando no RetroAchievements",
  idle: "Quase lá",
};

/** Buscando os jogos, com a saída para quem não quer esperar. */
export function Searching({ progress, info, onSkip }: { progress: number; info: SyncProgress; onSkip: () => void }) {
  const [canSkip, setCanSkip] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setCanSkip(true), 4000);
    return () => clearTimeout(id);
  }, []);
  return (
    <div className="auth-panel">
      <div>
        <h1>Ligando seus jogos</h1>
        <p className="auth-hint">
          {info.total > 0 && <span aria-hidden="true">{info.done} de {info.total}. </span>}
          {PHASE_TEXT[info.phase]}.
        </p>
      </div>
      <span className="auth-sr" role="progressbar" aria-label="Progresso da busca" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} />
      {canSkip && (
        <div className="auth-actions">
          <button type="button" className="auth-link" onClick={onSkip}>Entrar enquanto o Orbit busca</button>
        </div>
      )}
    </div>
  );
}

export function SyncError({ message, onBack, onLibrary }: { message: string; onBack?: () => void; onLibrary: () => void }) {
  return (
    <div className="auth-panel">
      <h1>Aviso na sincronização</h1>
      <p className="auth-hint">Os jogos instalados foram lidos, mas houve um aviso ao buscar horas e conquistas.</p>
      <ErrorLine message={message} />
      <div className="auth-actions">
        <Button variant="accent" autoFocus onClick={onLibrary}>Ir para a biblioteca</Button>
        {onBack && <Button onClick={onBack}>Voltar</Button>}
      </div>
    </div>
  );
}

export function Welcome({ name }: { name: string }) {
  return (
    <div className="auth-panel">
      <h1>{name ? `Que bom te ver, ${name}` : "Que bom te ver"}</h1>
    </div>
  );
}

export function Ready({ games, onOpen }: { games: number | null; onOpen: () => void }) {
  return (
    <div className="auth-panel">
      <div>
        <h1>Seu Orbit está pronto</h1>
        {games !== null && <p className="auth-hint">{games} {games === 1 ? "jogo" : "jogos"} na sua Biblioteca.</p>}
      </div>
      <div className="auth-actions">
        <Button variant="accent" autoFocus onClick={onOpen}>Abrir o Orbit</Button>
      </div>
    </div>
  );
}
