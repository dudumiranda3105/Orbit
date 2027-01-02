import type { CSSProperties } from "react";
import { Segmented, Toggle } from "../../ui";
import type { Settings } from "../../lib/services/api";
import { Row, Section, type SectionId } from "./parts";

const ACCENTS = [
  { name: "Roxo", color: "#7b5cd6" },
  { name: "Azul", color: "#5b67ff" },
  { name: "Verde", color: "#10b981" },
  { name: "Rosa", color: "#ec4899" },
  { name: "Laranja", color: "#f97316" },
  { name: "Branco", color: "#f2f2f2" },
] as const;

export function Aparencia({
  active,
  settings,
  onAccent,
  onPatch,
}: {
  active: SectionId;
  settings: Settings;
  onAccent: (color: string) => void;
  onPatch: (patch: Partial<Settings>) => void;
}) {
  return (
    <Section
      id="aparencia"
      active={active}
      title="Aparência"
      intro="Cor de destaque e o que acontece ao abrir o Orbit."
    >
      <Row title="Cor de destaque" desc="Aparece nos botões, nas órbitas e nas conquistas.">
        <div className="so-cores">
          {ACCENTS.map((a) => (
            <button
              key={a.color}
              type="button"
              title={a.name}
              aria-label={a.name}
              aria-pressed={settings.accent.toLowerCase() === a.color}
              data-color={a.color}
              style={{ "--c": a.color } as CSSProperties}
              onClick={() => onAccent(a.color)}
            />
          ))}
        </div>
      </Row>
      <Row title="Abrir o Orbit na" desc="Tela que aparece quando o app abre." className="so-row-seg">
        <Segmented
          label="Tela inicial"
          value={settings.startScreen}
          options={[
            { value: "home", label: "Home" },
            { value: "library", label: "Biblioteca" },
          ]}
          onChange={(startScreen) => onPatch({ startScreen })}
        />
      </Row>
      <Row
        title="Abrir junto com o Windows"
        desc="Começa escondido, perto do relógio, para acompanhar suas sessões."
      >
        <Toggle
          label="Abrir junto com o Windows"
          hideLabel
          checked={settings.autostart}
          onChange={(autostart) => onPatch({ autostart })}
        />
      </Row>
    </Section>
  );
}
