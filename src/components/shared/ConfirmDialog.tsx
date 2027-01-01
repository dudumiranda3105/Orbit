import { useContext, useId, useState, type ReactNode } from "react";
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { Button, SkyDialog } from "../../ui";
import { home } from "../../lib/services/api";
import { media } from "../../lib/utils/media";
import "./ConfirmDialog.css";

/** A foto da pessoa no formato escolhido; sem foto, a inicial. */
function Face() {
  const { data } = useQuery({ queryKey: ["home"], queryFn: home });
  const [broken, setBroken] = useState<string | null>(null);
  const avatar = data?.card.avatar;
  return (
    <span className={"confirm-face" + (data?.card.avatarShape === "square" ? " square" : "")}>
      {avatar && avatar !== broken ? (
        <img src={media(avatar)} alt="" decoding="async" onError={() => setBroken(avatar)} />
      ) : (
        data?.card.name?.[0]?.toUpperCase()
      )}
    </span>
  );
}

export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  icon,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  icon: ReactNode;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const client = useContext(QueryClientContext);
  return (
    <SkyDialog small labelledBy={id} busy={busy} onClose={onClose}>
      {(close) => (
        <div className="confirm">
          <div className="confirm-link" aria-hidden="true">
            {client ? <Face /> : <span className="confirm-face" />}
            <svg viewBox="0 0 220 60">
              <path className="left" d="M4 30L52 14L98 34" />
              <path className="right" d="M122 26L168 46L216 30" />
              <path className="bond" d="M98 34L122 26" />
              {[[52, 14], [98, 34], [122, 26], [168, 46]].map(([x, y]) => (
                <circle key={x} cx={x} cy={y} r="3" />
              ))}
            </svg>
            <span className="confirm-target">{icon}</span>
          </div>
          <h2 id={id}>{title}</h2>
          <p>{text}</p>
          <div className="confirm-foot">
            <Button data-autofocus disabled={busy} onClick={close}>
              Cancelar
            </Button>
            <Button variant="danger-solid" className="confirm-go" disabled={busy} onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </div>
        </div>
      )}
    </SkyDialog>
  );
}
