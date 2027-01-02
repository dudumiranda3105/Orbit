import { Button, EventHorizon, PlanetShield, StarLog } from "../../ui";
import { AppVersion } from "../layout/AppVersion";
import { Row, Section, type SectionId } from "./parts";

export function Sobre({ active, onOpenLog }: { active: SectionId; onOpenLog: () => void }) {
  return (
    <Section id="sobre" active={active} title="Sobre">
      <Row
        icon={<EventHorizon size={26} />}
        title="Orbit"
        desc={
          <>
            <AppVersion /> sob licença MIT
          </>
        }
      />
      <Row
        icon={<PlanetShield size={24} />}
        title="Privacidade"
        desc="Sua biblioteca e suas conquistas ficam neste PC. Com conta no Orbit, seu e-mail, nome e bio vão para a nuvem. A foto só vai com o Discord ligado. Para reconhecer jogos sem loja, o Orbit envia o nome do jogo ou da pasta à busca da Steam, sem dados da conta. Com o RetroAchievements ligado, o Orbit consulta sua conta lá, e a chave fica guardada no Windows."
      />
      <Row
        icon={<StarLog size={24} />}
        title="Registro de erros"
        desc="Se algo der errado, mande o arquivo orbit.log. Ele pode citar jogos e pastas, mas não guarda suas chaves."
      >
        <Button size="sm" onClick={onOpenLog}>
          Abrir pasta
        </Button>
      </Row>
    </Section>
  );
}
