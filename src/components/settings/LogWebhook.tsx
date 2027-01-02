import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getLogWebhookStatus, setLogWebhook } from "../../lib/services/api";
import { Meteor, Button } from "../../ui";
import { Ok, Row } from "./parts";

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
    <Row
      icon={<Meteor size={24} />}
      title="Enviar erros para o Discord"
      desc="Manda os erros novos para um canal seu, com o nome do seu perfil e a versão do Orbit. Eles podem citar nomes de jogos e pastas."
      below={
        (!data?.connected || problem) && (
          <>
            {!data?.connected && (
              <form
                className="so-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (url.trim() && !save.isPending) save.mutate(url.trim());
                }}
              >
                <input
                  className="so-input"
                  type="password"
                  autoComplete="off"
                  aria-label="Webhook do Discord"
                  placeholder="https://discord.com/api/webhooks/..."
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
                <Button type="submit" size="sm" disabled={!url.trim() || save.isPending}>
                  {save.isPending ? "Conectando" : "Conectar"}
                </Button>
              </form>
            )}
            {problem && (
              <p className="so-err" role="alert">
                {problem}
              </p>
            )}
          </>
        )
      }
    >
      {data?.connected && (
        <>
          <Ok>Conectado</Ok>
          <Button size="sm" disabled={save.isPending} onClick={() => save.mutate("")}>
            Desconectar
          </Button>
        </>
      )}
    </Row>
  );
}
