import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle,
  Cloud,
  EnvelopeSimple,
  Eye,
  EyeSlash,
  LockSimple,
  User,
} from "@phosphor-icons/react";
import logo from "../assets/logo.png";
import { updateProfile } from "../lib/api";
import {
  fetchCloudProfile,
  getSupabaseConfig,
  saveSupabaseConfig,
  setOfflineBypass,
  signInWithPassword,
  signUpWithPassword,
} from "../lib/supabase";
import { WindowControls } from "../components/WindowControls";

type Mode = "login" | "signup";

export function Auth({ onDone }: { onDone?: () => void }) {
  const navigate = useNavigate();
  const existingCfg = getSupabaseConfig();
  const [mode, setMode] = useState<Mode>("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPass, setShowPass] = useState(false);

  const [showConfig, setShowConfig] = useState(false);
  const [supaUrl, setSupaUrl] = useState(existingCfg?.url ?? "");
  const [supaKey, setSupaKey] = useState(existingCfg?.anonKey ?? "");
  const [configured, setConfigured] = useState(Boolean(existingCfg));

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function finish() {
    if (onDone) onDone();
    else navigate("/", { replace: true });
  }

  function handleSaveConfig() {
    setError("");
    setNotice("");
    try {
      saveSupabaseConfig({ url: supaUrl, anonKey: supaKey });
      setConfigured(true);
      setShowConfig(false);
      setNotice("Projeto Supabase configurado.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");

    if (!email.trim() || !password) {
      setError("Preencha e-mail e senha.");
      return;
    }

    if (mode === "signup") {
      if (!username.trim()) {
        setError("Escolha um nome de usuário.");
        return;
      }
      if (password.length < 6) {
        setError("A senha precisa ter pelo menos 6 caracteres.");
        return;
      }
      if (password !== confirm) {
        setError("As senhas não coincidem.");
        return;
      }
    }

    if (!getSupabaseConfig() && !supaUrl.trim()) {
      setShowConfig(true);
      setError(
        "Configure a URL e a chave pública do seu projeto Supabase abaixo.",
      );
      return;
    }

    // Se o usuário preencheu a config do Supabase mas não clicou em salvar, salva agora
    if (!getSupabaseConfig() && supaUrl.trim() && supaKey.trim()) {
      try {
        saveSupabaseConfig({ url: supaUrl, anonKey: supaKey });
        setConfigured(true);
      } catch (cfgErr) {
        setError(cfgErr instanceof Error ? cfgErr.message : String(cfgErr));
        return;
      }
    }

    setBusy(true);
    try {
      if (mode === "login") {
        const session = await signInWithPassword(email, password);
        try {
          const cloud = await fetchCloudProfile(session);
          await updateProfile({
            name: cloud?.username || session.user.username,
            ...(cloud?.bio ? { bio: cloud.bio } : {}),
          });
        } catch {
          // local profile sync is best-effort
        }
        finish();
      } else {
        const res = await signUpWithPassword(email, password, username);
        if (res.session) {
          try {
            const cloud = await fetchCloudProfile(res.session);
            await updateProfile({
              name: cloud?.username || res.session.user.username,
            });
          } catch {
            // best-effort
          }
          finish();
        } else if (res.needsConfirmation) {
          setNotice(
            "Conta criada! Confira seu e-mail para confirmar o cadastro e depois entre.",
          );
          setMode("login");
          setPassword("");
          setConfirm("");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function continueOffline() {
    setOfflineBypass(true);
    finish();
  }

  return (
    <main className="auth-page">
      <div className="auth-drag" data-tauri-drag-region>
        <WindowControls floating />
      </div>

      <section className="auth-shell">
        <div className="auth-brand">
          <img className="auth-logo" src={logo} alt="Orbit" />
          <h1>Orbit</h1>
          <p>Sua biblioteca e conquistas em um só lugar.</p>
        </div>

        <div className="auth-card card">
          <div className="seg auth-seg" role="tablist" aria-label="Acesso">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={mode === "login" ? "on" : ""}
              onClick={() => {
                setMode("login");
                setError("");
                setNotice("");
              }}
            >
              Entrar
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signup"}
              className={mode === "signup" ? "on" : ""}
              onClick={() => {
                setMode("signup");
                setError("");
                setNotice("");
              }}
            >
              Criar conta
            </button>
          </div>

          <form
            key={mode}
            className="auth-form"
            onSubmit={handleSubmit}
            noValidate
          >
            {mode === "signup" && (
              <div className="field">
                <label htmlFor="auth-user">Nome de usuário</label>
                <div className="auth-input">
                  <User size={17} />
                  <input
                    id="auth-user"
                    autoComplete="username"
                    placeholder="Ex.: iSoft"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="field">
              <label htmlFor="auth-email">E-mail</label>
              <div className="auth-input">
                <EnvelopeSimple size={17} />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  placeholder="voce@exemplo.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="auth-pass">Senha</label>
              <div className="auth-input">
                <LockSimple size={17} />
                <input
                  id="auth-pass"
                  type={showPass ? "text" : "password"}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  placeholder={
                    mode === "login" ? "Sua senha" : "Mínimo de 6 caracteres"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="auth-eye"
                  aria-label={showPass ? "Ocultar senha" : "Mostrar senha"}
                  onClick={() => setShowPass((v) => !v)}
                >
                  {showPass ? <EyeSlash size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            {mode === "signup" && (
              <div className="field">
                <label htmlFor="auth-confirm">Confirmar senha</label>
                <div className="auth-input">
                  <LockSimple size={17} />
                  <input
                    id="auth-confirm"
                    type={showPass ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Repita a senha"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                  />
                </div>
              </div>
            )}

            {error && <p role="alert">{error}</p>}
            {notice && (
              <p className="auth-notice" role="status">
                <CheckCircle size={16} weight="fill" />
                {notice}
              </p>
            )}

            <button
              type="submit"
              className="btn acc auth-submit"
              disabled={busy}
            >
              {busy
                ? mode === "login"
                  ? "Entrando…"
                  : "Criando conta…"
                : mode === "login"
                  ? "Entrar no Orbit"
                  : "Criar conta"}
              <ArrowRight size={17} weight="bold" />
            </button>
          </form>

          <div className="auth-cloud">
            <button
              type="button"
              className="auth-link"
              onClick={() => setShowConfig((v) => !v)}
            >
              <Cloud size={15} />
              {configured
                ? "Projeto Supabase conectado (alterar)"
                : "Configurar projeto Supabase"}
            </button>

            {showConfig && (
              <div className="auth-supa-box">
                <div className="field">
                  <label htmlFor="supa-url">URL do projeto Supabase</label>
                  <input
                    id="supa-url"
                    placeholder="https://seu-projeto.supabase.co"
                    value={supaUrl}
                    onChange={(e) => setSupaUrl(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="supa-key">Chave pública (anon key)</label>
                  <input
                    id="supa-key"
                    type="password"
                    autoComplete="off"
                    placeholder="eyJhbGciOi..."
                    value={supaKey}
                    onChange={(e) => setSupaKey(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="btn soft sm"
                  onClick={handleSaveConfig}
                >
                  Salvar configuração Supabase
                </button>
              </div>
            )}
          </div>

          <div className="auth-footer">
            <button
              type="button"
              className="auth-offline"
              onClick={continueOffline}
            >
              Continuar sem conta (modo local)
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
