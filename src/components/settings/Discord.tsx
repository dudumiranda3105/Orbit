import { Segmented, Toggle } from "../../ui";
import type { Settings } from "../../lib/services/api";
import { Row, Section, type SectionId } from "./parts";

const MODE_HELP = {
  auto: "Só quando o Discord não reconhece o jogo sozinho.",
  non_steam: "Só jogos sem loja.",
  all: "Sempre, com tempo de sessão e conquistas.",
};

export function Discord({
  active,
  settings,
  onEnable,
  onMode,
}: {
  active: SectionId;
  settings: Settings;
  onEnable: (enabled: boolean) => void;
  onMode: (mode: keyof typeof MODE_HELP) => void;
}) {
  const mode = settings.discordRpcMode ?? "auto";
  return (
    <Section id="discord" active={active} title="Discord" intro="O que seus amigos veem no seu perfil do Discord.">
      <Row
        title="Mostrar no Discord"
        desc="Seus amigos veem o jogo aberto e a tela do Orbit. Com conta no Orbit, sua foto vai para um endereço público para aparecer lá."
      >
        <Toggle
          label="Mostrar no Discord"
          hideLabel
          checked={settings.discordRpc ?? false}
          onChange={onEnable}
        />
      </Row>
      <Row title="Quando mostrar" desc={MODE_HELP[mode]} className="so-row-seg">
        <Segmented
          label="Quando mostrar"
          value={mode}
          options={[
            { value: "auto", label: "Automático" },
            { value: "non_steam", label: "Só fora da Steam" },
            { value: "all", label: "Todos os jogos" },
          ]}
          onChange={onMode}
        />
      </Row>
    </Section>
  );
}
