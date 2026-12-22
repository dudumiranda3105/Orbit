import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getLogWebhookStatus, setLogWebhook } from "../lib/api";

export function LogWebhook() {
  const client = useQueryClient();
  const [url, setUrl] = useState("");
  const { data } = useQuery({
    queryKey: ["log-webhook"],
    queryFn: async () => (await getLogWebhookStatus()) ?? null,
  });
  const save = useMutation({
    mutationFn: setLogWebhook,
    onSuccess: () => {
      setUrl("");
      void client.invalidateQueries({ queryKey: ["log-webhook"] });
    },
  });
  const problem = save.error ? String(save.error) : data?.error;

  return (
    <div className="opt">
      <div className="tx">
        <b>Enviar erros para o Discord</b>
        <span>
          Manda os erros novos para um canal seu, com o nome do seu perfil e a
          versão do Orbit. Eles podem citar nomes de jogos e pastas.
        </span>
        {!data?.connected && (
          <div className="field" style={{ marginTop: 14 }}>
            <label htmlFor="log-webhook">Webhook do Discord</label>
            <div className="opt-actions">
              <input
                id="log-webhook"
                type="password"
                autoComplete="off"
                placeholder="https://discord.com/api/webhooks/..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                style={{ width: 360, maxWidth: "100%" }}
              />
              <button
                type="button"
                className="btn soft sm"
                disabled={!url.trim() || save.isPending}
                onClick={() => save.mutate(url.trim())}
              >
                {save.isPending ? "Conectando" : "Conectar"}
              </button>
            </div>
          </div>
        )}
        {problem && <span role="alert">{problem}</span>}
      </div>
      {data?.connected && (
        <button
          type="button"
          className="btn soft sm"
          disabled={save.isPending}
          onClick={() => save.mutate("")}
        >
          Desconectar
        </button>
      )}
    </div>
  );
}
