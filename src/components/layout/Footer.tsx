import type { MouseEvent } from "react";
import { Link } from "react-router-dom";
import logo from "../../assets/logo.png";
import { AppVersion } from "./AppVersion";
import "./Footer.css";

function toTop(e: MouseEvent<HTMLButtonElement>) {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  e.currentTarget
    .closest(".app-window")
    ?.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
}

export function Footer() {
  return (
    <footer className="app-footer">
      <Link to="/" className="app-footer-logo" aria-label="Orbit, ir para a Home">
        <img src={logo} alt="" />
      </Link>
      <div className="app-footer-meta">
        <AppVersion />
        <span>
          Feito por <b>iSoft</b>
        </span>
        <span>© {new Date().getFullYear()} Orbit</span>
      </div>
      <button type="button" className="app-footer-up" onClick={toTop}>
        Voltar ao topo
      </button>
    </footer>
  );
}
