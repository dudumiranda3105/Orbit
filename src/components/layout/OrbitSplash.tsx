import logo from "../../assets/logo.png";
import "./OrbitSplash.css";

export type WindowTransitionPhase = "idle" | "enter" | "exit";

export function OrbitSplash({ phase }: { phase: WindowTransitionPhase }) {
  if (phase === "idle") return null;

  return (
    <div
      className={"orbit-splash " + phase}
      aria-hidden="true"
    >
      <div className="orbit-splash-mark">
        <span className="orbit-splash-glow" />
        <img src={logo} alt="" />
      </div>
    </div>
  );
}
