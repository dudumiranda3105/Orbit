import { Link } from "react-router-dom";
import logo from "../assets/logo.png";
import "./Footer.css";

const APP_VERSION = "0.1.0";

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="app-footer">
      <div className="app-footer-in">
        <div className="app-footer-brand">
          <Link to="/" className="app-footer-logo-link" aria-label="Orbit">
            <img className="app-footer-logo" src={logo} alt="Orbit" />
          </Link>
          <div className="app-footer-meta">
            <span className="app-footer-ver">v{APP_VERSION}</span>
            <span className="app-footer-dot" aria-hidden="true" />
            <span className="app-footer-tag">
              Sua biblioteca, suas conquistas.
            </span>
          </div>
        </div>

        <div className="app-footer-copy">
          <span>
            Feito por <b>iSoft</b>
          </span>
          <span className="app-footer-dot" aria-hidden="true" />
          <span>© {year} Orbit</span>
        </div>
      </div>
    </footer>
  );
}
