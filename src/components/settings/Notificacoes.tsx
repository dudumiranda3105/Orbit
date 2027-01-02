import { Bell, Button, Segmented, Toggle } from "../../ui";
import type { Settings } from "../../lib/services/api";
import { Row, Section, type SectionId } from "./parts";

export function Notificacoes({
  active,
  settings,
  onPatch,
  testing,
  onTest,
}: {
  active: SectionId;
  settings: Settings;
  onPatch: (patch: Partial<Settings>) => void;
  testing: boolean;
  onTest: () => void;
}) {
  const toggle = (label: string, key: "notifyCard" | "notifyWindows" | "notifySound") => (
    <Toggle
      label={label}
      hideLabel
      checked={settings[key]}
      onChange={(value) => onPatch({ [key]: value })}
    />
  );
  return (
    <Section
      id="notificacoes"
      active={active}
      title="Notificações"
      intro="Como e onde o Orbit avisa quando você ganha uma conquista."
    >
      <Row title="Aviso dentro do jogo" desc="Funciona em janela e em tela cheia sem borda.">
        {toggle("Aviso dentro do jogo", "notifyCard")}
      </Row>
      <Row title="Posição do aviso" className="so-row-seg">
        <Segmented
          label="Posição do aviso"
          value={settings.notifyPosition}
          options={[
            { value: "top-right", label: "Em cima à direita" },
            { value: "bottom-right", label: "Embaixo à direita" },
            { value: "bottom-left", label: "Embaixo à esquerda" },
          ]}
          onChange={(notifyPosition) => onPatch({ notifyPosition })}
        />
      </Row>
      <Row title="Som" desc="Toca um som curto ao desbloquear.">
        {toggle("Som", "notifySound")}
      </Row>
      <Row title="Notificação do Windows" desc="Também fica na central de notificações.">
        {toggle("Notificação do Windows", "notifyWindows")}
      </Row>
      <div className="so-end">
        <Button disabled={testing} onClick={onTest}>
          <Bell size={18} />
          Ver um aviso
        </Button>
      </div>
    </Section>
  );
}
