import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowRight,
  CheckCircle,
  Cloud,
  EnvelopeSimple,
  Eye,
  EyeSlash,
  Key,
  LockSimple,
  UploadSimple,
  User,
  WarningCircle,
} from "@phosphor-icons/react";
import logo from "../assets/logo.png";
import {
  detectSteam,
  getProfile,
  getSettings,
  pickImage,
  setSecret,
  setSettings,
  syncNow,
  updateProfile,
  type LocalSteamUser,
  type SteamDetection,
  type SyncProgress,
} from "../lib/api";
import { background } from "../lib/media";
import {
  fetchCloudProfile,
  getStoredSession,
  getSupabaseConfig,
  notifyAuthChanged,
  saveCloudProfile,
  saveSupabaseConfig,
  setOfflineBypass,
  signInWithPassword,
  signUpWithPassword,
} from "../lib/supabase";
import { SourceIcon } from "../components/SourceIcon";
import { WindowControls } from "../components/WindowControls";

type Mode = "login" | "signup";
type Step = "auth" | "connect" | "syncing";

const PHASE_TEXT: Record<SyncProgress["phase"], string> = {
  stores: "Procurando jogos instalados na Steam…",
  folders: "Verificando pastas de jogos locais…",
  steam: "Importando biblioteca e conquistas da Steam…",
  idle: "Tudo pronto!",
};

export function Auth({ onDone }: { onDone?: () => void }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const existingCfg = getSupabaseConfig();
  const [step, setStep] = useState<Step>(() =>
    params.get("etapa") === "conectar" ? "connect" : "auth",
  );
  const [mode, setMode] = useState<Mode>("login");
  const [username, setUsername] = useState(
    () => getStoredSession()?.user.username || "",
  );
  const [onbAvatar, setOnbAvatar] = useState<string | null>(null);
  const [onbBio, setOnbBio] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPass, setShowPass] = useState(false);

  const [showConfig, setShowConfig] = useState(false);
  const [supaUrl, setSupaUrl] = useState(existingCfg?.url ?? "");
  const [supaKey, setSupaKey] = useState(existingCfg?.anonKey ?? "");
  const [configured, setConfigured] = useState(Boolean(existingCfg));

  const [steamInfo, setSteamInfo] = useState<SteamDetection | null>(null);
  const [steamSelected, setSteamSelected] = useState(true);
  const [selectedSteamId, setSelectedSteamId] = useState("");
  const [steamLocked, setSteamLocked] = useState(false);
  const [showSteamKey, setShowSteamKey] = useState(false);
  const [steamApiKey, setSteamApiKey] = useState("");
  const [syncError, setSyncError] = useState("");
  const [syncProg, setSyncProg] = useState<SyncProgress>({
    phase: "stores",
    done: 0,
    total: 0,
    error: null,
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (step !== "connect") return;
    let active = true;
    void Promise.all([
      detectSteam().catch(() => null),
      getSettings().catch(() => null),
      getProfile().catch(() => null),
    ]).then(([info, st, p]) => {
      if (!active) return;
      if (info) setSteamInfo(info);
      const locked = Boolean(st?.steamLocked && st?.steamId);
      setSteamLocked(locked);
      const users = info?.users ?? [];
      if (locked && st?.steamId) {
        setSelectedSteamId(st.steamId);
      } else if (st?.steamId && users.some((u) => u.steamId === st.steamId)) {
        setSelectedSteamId(st.steamId);
      } else if (users.length === 1) {
        setSelectedSteamId(users[0].steamId);
      } else if (users.length === 0 && info?.steamId) {
        setSelectedSteamId(info.steamId);
      } else if (st?.steamId) {
        setSelectedSteamId(st.steamId);
      }
      if (p) {
        if (!username && p.name && p.name !== "Jogador") setUsername(p.name);
        if (p.avatar) setOnbAvatar(p.avatar);
        if (p.bio) setOnbBio(p.bio);
      }
    });
    return () => {
      active = false;
    };
  }, [step]);

  useEffect(() => {
    if (step !== "syncing" || !isTauri()) return;
    let active = true;
    const p = listen<SyncProgress>("sync-progress", (e) => {
      if (active) setSyncProg(e.payload);
    });
    return () => {
      active = false;
      void p.then((off) => off()).catch(() => {});
    };
  }, [step]);

  function finish(target = "/") {
    window.dispatchEvent(new Event("orbit-profile-updated"));
    notifyAuthChanged();
    if (onDone) onDone();
    else navigate(target, { replace: true });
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
          // best-effort
        }
        window.dispatchEvent(new Event("orbit-profile-updated"));
        if (isTauri()) {
          setStep("syncing");
          try {
            await syncNow();
          } catch {
            // proceed even if remote API key isn't set
          }
          finish("/");
        } else {
          finish("/");
        }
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
          window.dispatchEvent(new Event("orbit-profile-updated"));
          setStep("connect");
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

  async function chooseOnbAvatar() {
    try {
      const path = await pickImage("avatar");
      if (path) setOnbAvatar(path);
    } catch (e) {
      setError(String(e));
    }
  }

  async function handleConnectSteam() {
    setError("");
    setSyncError("");
    const cleanName = username.trim();
    if (cleanName || onbAvatar || onbBio.trim()) {
      try {
        await updateProfile({
          ...(cleanName ? { name: cleanName } : {}),
          ...(onbAvatar ? { avatar: onbAvatar } : {}),
          ...(onbBio.trim() ? { bio: onbBio.trim() } : {}),
        });
        await saveCloudProfile({
          ...(cleanName ? { username: cleanName } : {}),
          ...(onbBio.trim() ? { bio: onbBio.trim() } : {}),
        });
      } catch {
        // best-effort
      }
    }
    if (!steamSelected) {
      finish("/");
      return;
    }
    const chosenId = selectedSteamId.trim() || steamInfo?.steamId || "";
    if (!steamLocked && !chosenId) {
      setError("Selecione qual conta da Steam será a sua conta principal.");
      return;
    }
    setStep("syncing");
    setSyncProg({ phase: "stores", done: 0, total: 0, error: null });
    try {
      if (steamApiKey.trim()) {
        await setSecret("steamApiKey", steamApiKey.trim());
      }
      if (!steamLocked && chosenId) {
        await setSettings({ steamId: chosenId, steamLocked: true });
      }
      await syncNow();
      finish("/biblioteca");
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : String(err));
    }
  }

  function continueOffline() {
    setOfflineBypass(true);
    finish("/");
  }

  const syncPct =
    syncProg.total > 0
      ? Math.min(100, Math.round((syncProg.done / syncProg.total) * 100))
      : undefined;

  return (
    <main className="auth-page">
      <div className="auth-drag" data-tauri-drag-region>
        <WindowControls floating />
      </div>

      <section className="auth-shell">
        <div className="auth-brand">
          <img className="auth-logo" src={logo} alt="Orbit" />
          <h1>Orbit</h1>
          <p>
            {step === "connect"
              ? "Escolha a plataforma que deseja conectar agora."
              : step === "syncing"
                ? "Preparando sua biblioteca e capas…"
                : "Sua biblioteca e conquistas em um só lugar."}
          </p>
        </div>

        {step === "auth" && (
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
                    <User size={19} />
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
                  <EnvelopeSimple size={19} />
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
                  <LockSimple size={19} />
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
                    {showPass ? <EyeSlash size={19} /> : <Eye size={19} />}
                  </button>
                </div>
              </div>

              {mode === "signup" && (
                <div className="field">
                  <label htmlFor="auth-confirm">Confirmar senha</label>
                  <div className="auth-input">
                    <LockSimple size={19} />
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
                  <CheckCircle size={18} weight="fill" />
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
                <ArrowRight size={18} weight="bold" />
              </button>
            </form>

            <div className="auth-cloud">
              <button
                type="button"
                className="auth-link"
                onClick={() => setShowConfig((v) => !v)}
              >
                <Cloud size={17} />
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
                    <label htmlFor="supa-key">Chave pública (publishable/anon)</label>
                    <input
                      id="supa-key"
                      type="password"
                      autoComplete="off"
                      placeholder="sb_publishable_..."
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
        )}

        {step === "connect" && (
          <div className="auth-card card connect-card">
            <h2>Configuração inicial</h2>
            <p className="connect-sub">
              Personalize seu perfil e conecte sua biblioteca Steam.
            </p>

            <div className="onb-profile">
              <div className="av onb-av" style={background(onbAvatar)}>
                {!onbAvatar && (username[0] || "O")}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="field">
                  <label htmlFor="onb-name">Nome no perfil</label>
                  <input
                    id="onb-name"
                    placeholder="Ex.: iSoft"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>
              </div>
              <button
                type="button"
                className="btn soft sm"
                onClick={() => void chooseOnbAvatar()}
              >
                <UploadSimple size={16} />
                Foto
              </button>
            </div>

            <div className="field" style={{ marginBottom: 18 }}>
              <label htmlFor="onb-bio">Bio (opcional)</label>
              <input
                id="onb-bio"
                placeholder="Ex.: Caçador de conquistas no PC"
                value={onbBio}
                onChange={(e) => setOnbBio(e.target.value)}
              />
            </div>

            <div className="lbl">Conectar plataformas</div>

            <button
              type="button"
              className={"platform-pick" + (steamSelected ? " on" : "")}
              aria-pressed={steamSelected}
              onClick={() => setSteamSelected((v) => !v)}
            >
              <div className="platform-ic">
                <SourceIcon kind="steam" size={28} />
              </div>
              <div className="platform-tx">
                <b>Steam</b>
                <span>
                  {steamInfo?.found
                    ? (steamInfo.users?.length ?? 0) > 1
                      ? `${steamInfo.users!.length} contas encontradas · ${steamInfo.installedCount} jogos no PC`
                      : steamInfo.personaName
                        ? `Conta detectada: ${steamInfo.personaName} · ${steamInfo.installedCount} jogos no PC`
                        : `Steam detectada · ${steamInfo.installedCount} jogos no PC`
                    : "Sincronize seus jogos instalados, horas e conquistas da Steam."}
                </span>
              </div>
              <div className={"platform-check" + (steamSelected ? " on" : "")}>
                {steamSelected && <CheckCircle size={22} weight="fill" />}
              </div>
            </button>

            {steamSelected && (
              <div className="connect-extra">
                {steamLocked ? (
                  <div className="steam-locked-box">
                    <LockSimple size={18} weight="fill" />
                    <div>
                      <b>
                        {steamInfo?.users?.find(
                          (u) => u.steamId === selectedSteamId,
                        )?.personaName || selectedSteamId}
                      </b>
                      <span>
                        Conta principal vinculada permanentemente (
                        {selectedSteamId}).
                      </span>
                    </div>
                  </div>
                ) : (steamInfo?.users?.length ?? 0) > 0 ? (
                  <div className="steam-users-wrap">
                    <div className="lbl">
                      Escolha sua conta principal da Steam
                    </div>
                    <div
                      className="steam-users"
                      role="radiogroup"
                      aria-label="Conta principal da Steam"
                    >
                      {(steamInfo?.users ?? []).map((u: LocalSteamUser) => {
                        const on = selectedSteamId === u.steamId;
                        return (
                          <button
                            key={u.steamId}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            className={"steam-user-opt" + (on ? " on" : "")}
                            onClick={() => {
                              setSelectedSteamId(u.steamId);
                              setError("");
                            }}
                          >
                            <div
                              className="av steam-user-av"
                              style={background(u.avatar)}
                            >
                              {!u.avatar &&
                                (u.personaName[0] || u.accountName[0] || "S")}
                            </div>
                            <div className="steam-user-tx">
                              <div className="steam-user-top">
                                <b>{u.personaName || u.accountName}</b>
                                {u.mostRecent && (
                                  <span className="steam-tag">Recente</span>
                                )}
                              </div>
                              <span>
                                {u.accountName ? `@${u.accountName} · ` : ""}
                                {u.steamId}
                              </span>
                            </div>
                            <div
                              className={
                                "platform-check" + (on ? " on" : "")
                              }
                            >
                              {on && <CheckCircle size={20} weight="fill" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    <p className="steam-lock-warn">
                      <LockSimple size={15} weight="bold" />
                      Atenção: depois de vincular sua conta principal da Steam,
                      ela não poderá ser alterada.
                    </p>
                  </div>
                ) : (
                  <div className="steam-users-wrap">
                    <div className="field">
                      <label htmlFor="onb-steam-id">
                        Perfil Steam principal (ID, link ou nome)
                      </label>
                      <input
                        id="onb-steam-id"
                        placeholder="Ex.: 76561199078333878 ou link do perfil"
                        value={selectedSteamId}
                        onChange={(e) => {
                          setSelectedSteamId(e.target.value);
                          setError("");
                        }}
                      />
                    </div>
                    <p className="steam-lock-warn">
                      <LockSimple size={15} weight="bold" />
                      Atenção: depois de vincular sua conta principal da Steam,
                      ela não poderá ser alterada.
                    </p>
                  </div>
                )}

                <button
                  type="button"
                  className="auth-link"
                  style={{ marginTop: 12 }}
                  onClick={() => setShowSteamKey((v) => !v)}
                >
                  <Key size={16} />
                  {showSteamKey
                    ? "Ocultar chave da Steam Web API"
                    : "Opcional: chave da Steam Web API (para jogos não instalados)"}
                </button>
                {showSteamKey && (
                  <div className="field" style={{ marginTop: 10 }}>
                    <label htmlFor="onb-steam-key">Chave da Steam Web API</label>
                    <input
                      id="onb-steam-key"
                      type="password"
                      autoComplete="off"
                      placeholder="Cole sua chave da Steam Web API"
                      value={steamApiKey}
                      onChange={(e) => setSteamApiKey(e.target.value)}
                    />
                  </div>
                )}
              </div>
            )}

            {error && <p role="alert">{error}</p>}

            <button
              type="button"
              className="btn acc auth-submit"
              style={{ marginTop: 18 }}
              onClick={() => void handleConnectSteam()}
            >
              {steamSelected
                ? steamLocked
                  ? "Sincronizar Steam"
                  : "Vincular conta principal e sincronizar"
                : "Entrar no Orbit"}
              <ArrowRight size={18} weight="bold" />
            </button>

            <div className="auth-footer">
              <button
                type="button"
                className="auth-offline"
                onClick={() => finish("/")}
              >
                Pular por enquanto
              </button>
            </div>
          </div>
        )}

        {step === "syncing" && (
          <div className="auth-card card sync-card" role="status">
            <div className="sync-card-head">
              <SourceIcon kind="steam" size={28} />
              <div>
                <h2>
                  {syncError ? "Aviso na sincronização" : "Sincronizando Steam"}
                </h2>
                <p>
                  {syncError
                    ? "Os jogos instalados foram lidos, mas houve um aviso ao buscar horas e conquistas:"
                    : PHASE_TEXT[syncProg.phase] || "Lendo seus jogos…"}
                </p>
              </div>
            </div>
            {syncError ? (
              <>
                <p role="alert" className="sync-err-box">
                  <WarningCircle size={18} weight="fill" />
                  <span>{syncError}</span>
                </p>
                <div className="sync-err-actions">
                  <button
                    type="button"
                    className="btn soft sm"
                    onClick={() => {
                      setSyncError("");
                      setStep("connect");
                    }}
                  >
                    Voltar
                  </button>
                  <button
                    type="button"
                    className="btn acc sm"
                    onClick={() => finish("/biblioteca")}
                  >
                    Ir para a biblioteca
                    <ArrowRight size={16} weight="bold" />
                  </button>
                </div>
              </>
            ) : (
              <>
                <div
                  className="sync-track"
                  role="progressbar"
                  aria-valuenow={syncPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <b
                    className={syncPct === undefined ? "indeterminate" : ""}
                    style={
                      syncPct !== undefined
                        ? { width: syncPct + "%" }
                        : undefined
                    }
                  />
                </div>
                {syncProg.total > 0 && (
                  <small className="sync-count">
                    {syncProg.done} de {syncProg.total}
                  </small>
                )}
              </>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
