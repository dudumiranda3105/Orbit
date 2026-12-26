import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Button,
  Check,
  Cloud,
  OrbitPulse,
  PlanetCard,
  PlanetFlag,
  SignOut,
} from "../../ui";
import { LogWebhook } from "../LogWebhook";
import { Row, Section, type SectionId } from "./parts";

export function Desenvolvimento({
  active,
  session,
  onSignOut,
  onSignIn,
  onSetup,
  appId,
  saving,
  onSaveAppId,
  diagnostic,
}: {
  active: SectionId;
  session: { user: { username: string; email: string } } | null;
  onSignOut: () => void;
  onSignIn: () => void;
  onSetup: () => void;
  appId: string;
  saving: boolean;
  onSaveAppId: (value: string | null, done: () => void) => void;
  diagnostic: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const value = draft ?? appId;
  return (
    <Section id="dev" active={active} title="Desenvolvimento" intro="Só aparece enquanto o Orbit roda em modo de desenvolvimento.">
      <Row
        icon={<Cloud size={24} />}
        title="Conta Orbit (Supabase)"
        desc={
          session
            ? `Conectado como ${session.user.username} (${session.user.email})`
            : "Entre ou crie uma conta na nuvem pelo Supabase."
        }
      >
        {session ? (
          <Button size="sm" onClick={onSignOut}>
            <SignOut size={16} />
            Sair da conta
          </Button>
        ) : (
          <Button size="sm" variant="accent" onClick={onSignIn}>
            Entrar ou criar conta
          </Button>
        )}
      </Row>
      <Row
        icon={<PlanetCard size={24} />}
        title="Application ID do Discord"
        desc={
          <>
            Crie um app grátis chamado <strong>Orbit</strong> no{" "}
            <button
              type="button"
              className="link-inline"
              onClick={() => void openUrl("https://discord.com/developers/applications")}
            >
              Discord Developer Portal
            </button>{" "}
            e cole o Application ID aqui (somente números).
          </>
        }
        below={
          <form
            className="so-form"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = value.trim();
              onSaveAppId(trimmed || null, () => {
                setDraft(null);
                setSaved(Boolean(trimmed));
              });
            }}
          >
            <input
              className="so-input"
              inputMode="numeric"
              aria-label="Application ID do Discord"
              placeholder="Ex.: 1584014895001632900"
              value={value}
              onChange={(e) => {
                setSaved(false);
                setDraft(e.target.value);
              }}
            />
            <Button type="submit" size="sm" disabled={saving}>
              {saved ? (
                <>
                  <Check size={15} weight="bold" />
                  Salvo
                </>
              ) : (
                "Salvar"
              )}
            </Button>
          </form>
        }
      />
      <LogWebhook />
      <Row
        icon={<PlanetFlag size={24} />}
        title="Configuração inicial"
        desc="Reabre o assistente de primeira execução para testar o fluxo."
      >
        <Button size="sm" onClick={onSetup}>
          Testar configuração inicial
        </Button>
      </Row>
      <Row icon={<OrbitPulse size={24} />} title="Diagnóstico" desc={diagnostic} />
    </Section>
  );
}
