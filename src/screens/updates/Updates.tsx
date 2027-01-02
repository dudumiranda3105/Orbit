import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  ArrowSquareOut, ArrowsClockwise, DownloadSimple, HardDrives, Power, UserCircle,
} from "@phosphor-icons/react";
import { version } from "../../../package.json";
import { Button, buttonClass } from "../../ui/controls/Button";
import { easeOut, tween } from "../../ui/foundation/motion";
import { useAppUpdate } from "../../lib/services/updates";
import "./Updates.css";

const releasesUrl = "https://github.com/dudumiranda3105/Orbit/releases";
const highlights = [
  {
    title: "Backup dos dados locais",
    label: "Backup",
    position: [14, 54.56],
    icon: HardDrives,
    description: "O Orbit faz uma cópia antes de migrar o banco e avisa se ele exigir uma versão mais recente. Você também pode exportar e restaurar backups.",
    destination: { section: "dados", label: "Abrir Dados locais" },
  },
  {
    title: "Inicialização com o Windows",
    label: "Windows",
    position: [38, 23.84],
    icon: Power,
    description: "Você escolhe se o Orbit inicia com o Windows. Ao fechar a janela pela primeira vez, o app explica como reabrir ou sair pela bandeja.",
  },
  {
    title: "Recuperação e exclusão de conta",
    label: "Conta",
    position: [62, 23.84],
    icon: UserCircle,
    description: "Receba um código por e-mail para redefinir a senha. Em Contas e lojas, você também pode excluir sua conta online.",
    destination: { section: "contas", label: "Abrir Contas e lojas" },
  },
  {
    title: "Atualizações dentro do app",
    label: "Atualizador",
    position: [86, 54.56],
    icon: DownloadSimple,
    description: "O Orbit verifica se há uma versão nova. Quando ela estiver disponível, você pode baixá-la e instalá-la nesta página.",
  },
];

const orbitPath = "M0 260 Q500 -140 1000 260";
// Mesma parábola do SVG, em coordenadas da viewBox.
const orbitY = (x: number) => 60 + .0008 * (x - 500) ** 2;

const stars = [
  [55, 53], [93, 122], [122, 64], [194, 228], [207, 44], [242, 162],
  [284, 206], [310, 54], [334, 230], [409, 26], [479, 55], [507, 19],
  [558, 141], [585, 216], [667, 35], [710, 243], [748, 62], [772, 180],
  [819, 80], [847, 246], [911, 49], [928, 192], [959, 107], [970, 238],
];

function ReleaseOrbit() {
  const [selected, setSelected] = useState(0);
  const [shown, setShown] = useState(0);
  const { title, description, destination } = highlights[shown];
  const detail = useRef<HTMLDivElement>(null);
  const comet = useRef<SVGGElement>(null);
  const gradient = useRef<SVGLinearGradientElement>(null);
  const trail = useRef<SVGPathElement>(null);
  const head = useRef<SVGCircleElement>(null);
  const currentX = useRef(highlights[0].position[0] * 10);
  const cancel = useRef(() => {});
  useEffect(() => () => cancel.current(), []);

  function select(index: number) {
    if (index === selected) return;
    cancel.current();
    setSelected(index);
    const start = currentX.current;
    const end = highlights[index].position[0] * 10;
    const opacity = Number(detail.current?.style.opacity || 1);
    let swapped = false;
    cancel.current = tween(720, (t) => {
      // A cauda segue a mesma curva com um pequeno atraso.
      const at = (time: number) => start + (end - start) * (1 - Math.cos(Math.PI * time)) / 2;
      const x = at(t);
      currentX.current = x;
      const tail = at(Math.max(0, t - .16));
      gradient.current?.setAttribute("x1", String(tail));
      gradient.current?.setAttribute("x2", String(x));
      const mid = (tail + x) / 2;
      const controlY = 2 * orbitY(mid) - (orbitY(tail) + orbitY(x)) / 2;
      const y = orbitY(x);
      trail.current?.setAttribute("d",
        `M${tail} ${orbitY(tail)} Q${mid} ${controlY - 1} ${x} ${y - 3.5} V${y + 3.5} Q${mid} ${controlY + 1} ${tail} ${orbitY(tail)}Z`,
      );
      head.current?.setAttribute("transform", `translate(${x} ${y})`);
      if (comet.current) comet.current.style.opacity = String(Math.min(1, t * 8, (1 - t) * 6));

      if (t >= .25 && !swapped) {
        swapped = true;
        setShown(index);
      }
      if (detail.current) {
        const fade = swapped ? easeOut((t - .25) / .75) : opacity * (1 - t * 4);
        detail.current.style.opacity = String(fade);
        detail.current.style.transform = `translateY(${(swapped ? 8 : -5) * (1 - fade)}px)`;
      }
    }, t => t);
  }
  return (
    <section className="updates-release" aria-labelledby="release-060">
      <div className="updates-map">
        <svg className="updates-sky" viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
          <path className="updates-orbit-line" d={orbitPath} />
          <linearGradient ref={gradient} id="updates-tail" gradientUnits="userSpaceOnUse">
            <stop stopColor="var(--accent)" stopOpacity="0" />
            <stop offset=".65" stopColor="var(--accent-text)" />
            <stop offset="1" stopColor="white" />
          </linearGradient>
          <g ref={comet} className="updates-comet">
            <path ref={trail} fill="url(#updates-tail)" />
            <circle ref={head} r="5" fill="white" />
          </g>
          <path className="updates-star-line" d="M55 53 122 64 93 122M409 26 479 55 507 19M748 62 819 80 911 49 959 107M194 228 284 206 334 230" />
          {stars.map(([x, y], i) => <circle key={x} cx={x} cy={y} r={i % 4 === 0 ? 2 : 1} />)}
        </svg>
        <div className="updates-horizon" aria-hidden="true" />
        <h2 id="release-060">Novidades da versão <strong>0.6.0</strong></h2>
        <div className="updates-points" role="group" aria-label="Novidades da 0.6.0">
          {highlights.map(({ label, icon: Icon, position }, index) => (
            <button
              key={label}
              type="button"
              aria-pressed={selected === index}
              aria-controls="release-highlight"
              onClick={() => select(index)}
              style={{ "--point-x": `${position[0]}%`, "--point-y": `${position[1]}%` } as CSSProperties}
            >
              <span className="updates-planet"><Icon weight={selected === index ? "fill" : "regular"} size={23} aria-hidden="true" /></span>
              <span className="updates-point-label">{label}</span>
            </button>
          ))}
        </div>
      </div>
      <div ref={detail} className="updates-detail" id="release-highlight" inert={shown !== selected}>
        <span className="updates-index" aria-hidden="true">{String(shown + 1).padStart(2, "0")} / {String(highlights.length).padStart(2, "0")}</span>
        <div aria-live="polite">
          <h3>{title}</h3>
          <p>{description}</p>
        </div>
        {destination && (
          <Link className={buttonClass({ size: "sm" })} to="/configuracoes" state={{ section: destination.section }}>
            {destination.label} <ArrowSquareOut size={15} aria-hidden="true" />
          </Link>
        )}
      </div>
    </section>
  );
}

export function Updates() {
  const update = useAppUpdate();
  const [installing, setInstalling] = useState(false);
  const [installError, setInstallError] = useState("");
  const available = update.data?.status === "available" ? update.data.version : null;

  async function install(nextVersion: string) {
    setInstalling(true);
    setInstallError("");
    try {
      await invoke("install_update", { version: nextVersion });
    } catch {
      setInstallError("Não foi possível instalar a atualização. Verifique novamente e tente de novo.");
    } finally {
      setInstalling(false);
    }
  }

  const status = installing ? "Baixando e instalando a atualização…"
    : update.isFetching ? "Verificando atualizações…"
    : update.isError ? "Não foi possível consultar as atualizações agora."
    : available ? `A versão ${available} está disponível.`
    : update.data?.status === "current" ? "Você está na versão mais recente."
    : "A verificação automática está indisponível nesta instalação.";

  return (
    <main className="wrap updates">
      <header className="updates-head">
        <div className="updates-version">
          <h1>Atualizações</h1>
          <p role="status"><strong>Orbit {version}</strong> {status}</p>
          {installError && <p className="so-err" role="alert">{installError}</p>}
        </div>
        <div className="updates-actions">
          {available && !update.isError && (
            <Button variant="accent" disabled={installing || update.isFetching} onClick={() => void install(available)}>
              <DownloadSimple size={18} /> Baixar e instalar
            </Button>
          )}
          {isTauri() && update.data?.status !== "unconfigured" && (
            <Button disabled={update.isFetching || installing} onClick={() => {
              setInstallError("");
              void update.refetch();
            }}>
              <ArrowsClockwise size={18} /> Verificar agora
            </Button>
          )}
          {(!isTauri() || update.isError || update.data?.status === "unconfigured") && (
            <a href={releasesUrl} target="_blank" rel="noreferrer" className={buttonClass()}>
              Versões no GitHub <ArrowSquareOut size={17} />
            </a>
          )}
        </div>
      </header>
      <ReleaseOrbit />
    </main>
  );
}
