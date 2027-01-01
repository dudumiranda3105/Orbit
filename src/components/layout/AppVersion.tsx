import { version } from "../../../package.json";
import "./AppVersion.css";

export function AppVersion() {
  return (
    <span className="app-version">
      Versão {version} <span className="app-version-tag">alpha</span>
    </span>
  );
}
