import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  steamFamilyDisconnect,
  steamFamilyQrBegin,
  steamFamilyQrPoll,
  type QrSession,
} from "../../lib/services/api";
import { Button, UsersThree } from "../../ui";
import { ConfirmDialog } from "../shared/ConfirmDialog";
import { Ok, Row } from "./parts";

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
  const [confirming, setConfirming] = useState(false);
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
      setConfirming(false);
      onDisconnected();
    } catch (e) {
      setStatus("idle");
      setConfirming(false);
      setError(String(e));
    }
  }

  return (
    <Row
      icon={<UsersThree size={24} />}
      title="Steam Família"
      desc="Mostra de quem é cada jogo compartilhado."
      below={
        (session || error) && (
          <>
            {session && (
              <div className="so-qr">
                {qrUrl ? (
                  <img src={qrUrl} alt="QR Code para conectar Steam Família" />
                ) : (
                  <div className="so-qr-wait">Gerando QR Code…</div>
                )}
                <div>
                  <b>
                    {status === "scanned"
                      ? "Confirme o login no app da Steam…"
                      : "Escaneie com o app da Steam no celular"}
                  </b>
                  <p>
                    Sua sessão fica salva só no Gerenciador de Credenciais do Windows e
                    puxa todos os jogos e donos da família automaticamente.
                  </p>
                  <Button size="sm" onClick={cancelQr}>
                    Cancelar
                  </Button>
                </div>
              </div>
            )}
            {error && (
              <p className="so-err" role="alert">
                {error}
              </p>
            )}
          </>
        )
      }
    >
      {session ? null : connected ? (
        <>
          <Ok>Conectada</Ok>
          <Button
            size="sm"
            variant="danger"
            disabled={status === "disconnecting"}
            onClick={() => setConfirming(true)}
          >
            {status === "disconnecting" ? "Desconectando…" : "Desconectar"}
          </Button>
        </>
      ) : (
        <Button size="sm" disabled={status === "loading"} onClick={startQr}>
          {status === "loading" ? "Gerando QR…" : "Conectar via QR Code"}
        </Button>
      )}
      {confirming && (
        <ConfirmDialog
          title="Desconectar a Steam Família?"
          text="O Orbit deixa de buscar os donos dos jogos da família. Você pode conectar de novo por QR Code."
          confirmLabel="Desconectar"
          icon={<UsersThree size={34} />}
          busy={status === "disconnecting"}
          onConfirm={() => void disconnect()}
          onClose={() => setConfirming(false)}
        />
      )}
    </Row>
  );
}
