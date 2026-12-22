import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  steamFamilyDisconnect,
  steamFamilyQrBegin,
  steamFamilyQrPoll,
  type QrSession,
} from "../lib/api";

export function SteamFamilyConnect({
  connected,
  onConnected,
  onDisconnected,
}: {
  connected: boolean;
  onConnected: () => void;
  onDisconnected: () => void;
}) {
  const [session, setSession] = useState<QrSession | null>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<
    "idle" | "loading" | "waiting" | "scanned" | "disconnecting"
  >("idle");
  const [error, setError] = useState("");
  const activeRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  function stopPolling() {
    activeRef.current = false;
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  useEffect(() => () => stopPolling(), []);

  useEffect(() => {
    if (!session?.challengeUrl) {
      setQrUrl(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(session.challengeUrl, { width: 176, margin: 1 })
      .then((url) => {
        if (!cancelled) setQrUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [session?.challengeUrl]);

  function schedulePoll(clientId: string, requestId: string, intervalSecs: number) {
    if (!activeRef.current) return;
    timerRef.current = window.setTimeout(async () => {
      if (!activeRef.current) return;
      try {
        const res = await steamFamilyQrPoll(clientId, requestId);
        if (!activeRef.current) return;
        if (res.status === "approved") {
          stopPolling();
          setSession(null);
          setStatus("idle");
          setError("");
          onConnected();
          return;
        }
        const nextClientId = res.newClientId ?? clientId;
        if (res.newChallengeUrl || res.newClientId) {
          setSession((prev) =>
            prev
              ? {
                  ...prev,
                  clientId: nextClientId,
                  challengeUrl: res.newChallengeUrl ?? prev.challengeUrl,
                }
              : prev,
          );
        }
        if (res.hadRemoteInteraction) {
          setStatus("scanned");
        }
        schedulePoll(nextClientId, requestId, intervalSecs);
      } catch (e) {
        if (!activeRef.current) return;
        stopPolling();
        setSession(null);
        setStatus("idle");
        setError(String(e));
      }
    }, Math.max(2, intervalSecs) * 1000);
  }

  async function startQr() {
    stopPolling();
    setError("");
    setStatus("loading");
    try {
      const next = await steamFamilyQrBegin();
      activeRef.current = true;
      setSession(next);
      setStatus("waiting");
      schedulePoll(next.clientId, next.requestId, next.intervalSecs);
    } catch (e) {
      setStatus("idle");
      setError(String(e));
    }
  }

  function cancelQr() {
    stopPolling();
    setSession(null);
    setStatus("idle");
    setError("");
  }

  async function disconnect() {
    stopPolling();
    setError("");
    setStatus("disconnecting");
    try {
      await steamFamilyDisconnect();
      setStatus("idle");
      onDisconnected();
    } catch (e) {
      setStatus("idle");
      setError(String(e));
    }
  }

  return (
    <div className="field key-saved">
      <label>Steam Família (donos de todos os jogos)</label>
      {connected && !session ? (
        <div className="key-saved-row">
          <span>Conectada para buscar todos os donos da família</span>
          <button
            type="button"
            className="btn soft sm"
            disabled={status === "disconnecting"}
            onClick={disconnect}
          >
            {status === "disconnecting" ? "Desconectando…" : "Desconectar"}
          </button>
        </div>
      ) : session ? (
        <div className="steam-qr-box">
          {qrUrl ? (
            <img
              src={qrUrl}
              alt="QR Code para conectar Steam Família"
              className="steam-qr-img"
            />
          ) : (
            <div className="steam-qr-placeholder">Gerando QR Code…</div>
          )}
          <div className="steam-qr-copy">
            <strong>
              {status === "scanned"
                ? "Confirme o login no app da Steam…"
                : "Escaneie com o app da Steam no celular"}
            </strong>
            <span>
              Sua sessão fica salva só no Gerenciador de Credenciais do Windows e
              puxa todos os jogos e donos da família automaticamente.
            </span>
            <button
              type="button"
              className="btn soft sm"
              onClick={cancelQr}
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div className="key-saved-row">
          <span>
            Conecte uma vez por QR Code para mostrar quem tem cópia de cada jogo.
          </span>
          <button
            type="button"
            className="btn soft sm"
            disabled={status === "loading"}
            onClick={startQr}
          >
            {status === "loading" ? "Gerando QR…" : "Conectar via QR Code"}
          </button>
        </div>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
