import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { MagnifyingGlass } from "./OrbitActionIcons";
import { home, listGames } from "../lib/api";
import { getStoredSession } from "../lib/supabase";
import { formatCount } from "../lib/format";
import { background } from "../lib/media";
import { OrbitNavIcon } from "./OrbitNavIcon";
import { WindowControls } from "./WindowControls";
import logo from "../assets/logo.png";
const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export function TopBar() {
  const [term, set] = useState(""),
    [idx, index] = useState(0),
    [cloudName, setCloudName] = useState(
      () => getStoredSession()?.user.username || "",
    );
  const ref = useRef<HTMLInputElement>(null),
    navigate = useNavigate(),
    { pathname } = useLocation();
  const { data } = useQuery({ queryKey: ["home"], queryFn: home });
  useEffect(() => {
    const sync = () => setCloudName(getStoredSession()?.user.username || "");
    window.addEventListener("orbit-auth", sync);
    return () => window.removeEventListener("orbit-auth", sync);
  }, []);
  const displayName =
    data?.card.name && data.card.name !== "Jogador"
      ? data.card.name
      : cloudName || data?.card.name || "Jogador";
  const avatar = data?.card.avatar;
  const { data: games = [], error } = useQuery({
    queryKey: ["search"],
    queryFn: () =>
      listGames({ sort: "name", installedOnly: false, includeHidden: false }),
    enabled: !!term.trim(),
  });
  const results = games
    .filter((g) => norm(g.name).includes(norm(term.trim())))
    .slice(0, 7);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.ctrlKey &&
        e.key.toLowerCase() === "k" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        ref.current?.focus();
        ref.current?.select();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const link = ({ isActive }: { isActive: boolean }) => (isActive ? "on" : "");
  function go(id: number) {
    navigate("/jogo/" + id);
    set("");
    ref.current?.blur();
  }
  return (
    <header data-tauri-drag-region>
      <Link to="/">
        <img className="logo" src={logo} alt="Orbit" />
      </Link>
      <nav className="orbit-nav">
        <NavLink to="/" end className={link}>
          <OrbitNavIcon name="home" />
          Home
        </NavLink>
        <NavLink
          to="/biblioteca"
          className={({ isActive }) =>
            isActive || pathname.startsWith("/jogo/") ? "on" : ""
          }
        >
          <OrbitNavIcon name="library" />
          Biblioteca
        </NavLink>
        <NavLink to="/conquistas" className={link}>
          <OrbitNavIcon name="achievements" />
          Conquistas
        </NavLink>
      </nav>
      <div
        className="search"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) set("");
        }}
      >
        <MagnifyingGlass size={20} />
        <input
          aria-label="Buscar jogo"
          placeholder="Buscar jogo"
          ref={ref}
          value={term}
          onChange={(e) => {
            set(e.target.value);
            index(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              set("");
              ref.current?.blur();
            }
            if (e.key === "Enter" && results[idx]) go(results[idx].id);
            if (
              e.key.startsWith("Arrow") &&
              results.length &&
              ["ArrowUp", "ArrowDown"].includes(e.key)
            ) {
              e.preventDefault();
              index(
                (idx + (e.key === "ArrowDown" ? 1 : -1) + results.length) %
                  results.length,
              );
            }
          }}
        />
        <kbd>Ctrl K</kbd>
        {term.trim() && (
          <div className="results">
            {results.map((g, i) => (
              <button
                key={g.id}
                className={i === idx ? "selected" : ""}
                onClick={() => go(g.id)}
              >
                {g.name}
              </button>
            ))}
            {!results.length &&
              (error ? "Falha na busca" : "Nenhum jogo encontrado")}
          </div>
        )}
      </div>
      <Link className="me" to="/perfil" aria-label={`Perfil de ${displayName}`}>
        <div
          className={`av orbit-profile-avatar${avatar ? " orbit-profile-avatar--photo" : ""}`}
          style={background(avatar)}
        >
          <OrbitNavIcon name="profile" />
        </div>
        <div>
          <b>{displayName}</b>
          <span>{formatCount(data?.card.achievements ?? 0)} conquistas</span>
        </div>
      </Link>
      <Link className="gear" aria-label="Configurações" to="/configuracoes">
        <OrbitNavIcon name="settings" />
        <span className="gear-tooltip" aria-hidden="true">Configurações</span>
      </Link>
      <WindowControls />
    </header>
  );
}
