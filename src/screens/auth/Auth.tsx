import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { isTauri } from "@tauri-apps/api/core";
import { Button } from "../../ui";
import logo from "../../assets/logo.png";
import { listGames, pickImage, setSecret, setSettings, skipLocalSteam, syncNow, updateProfile } from "../../lib/services/api";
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
} from "../../lib/services/supabase";
import { prefersReducedMotion } from "../../ui/foundation/motion";
import { WindowControls } from "../../components/layout/WindowControls";
import { AuthSky } from "./AuthSky";
import { RecoverPassword } from "./RecoverPassword";
import { BigInput, ErrorLine, PasswordInput } from "./fields";
import { PhotoStep } from "./PhotoStep";
import { RingStars, type Star } from "./RingStars";
import { SteamStep } from "./SteamStep";
import { SupabaseBox } from "./SupabaseBox";
import { GamesStep } from "./GamesStep";
import { PHASE_TEXT, Ready, Searching, SyncError, Welcome } from "./SyncPanel";
import { FLOWS, question, type Mode, type StepId } from "./steps";
import { useOrbitGames } from "./useOrbitGames";
import { useSteamSetup } from "./useSteamSetup";
import { useSyncProgress } from "./useSyncProgress";
import "./Auth.css";

type Phase = "form" | "confirm" | "sync" | "done";
/** Primeiro passo que ainda dá para mudar depois que a conta existe. */
const SETUP_START = FLOWS.signup.steps.indexOf("photo");
/** Pontos de jogos no planeta quando a busca termina. */
const PLANET_GAMES = 709;
/** Logo depois de o passo aparecer nenhum envio vale: é sobra do clique anterior. */
const SETTLE_MS = 250;
/** Até aqui um clique repetido ainda é o clique duplo que trocou o passo. */
const DOUBLE_CLICK_MS = 500;
/** Quem entrou nunca espera mais que isto pela saudação. */
const WELCOME_MAX_MS = 3000;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function useSize() {
  const ref = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ width: 1280, height: 800 });
  useLayoutEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

export function Auth({ onDone }: { onDone?: () => void }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const existingCfg = getSupabaseConfig();
  const [connecting] = useState(() => params.get("etapa") === "conectar");
  const [mode, setMode] = useState<Mode>(connecting ? "signup" : "login");
  const [index, setIndex] = useState(connecting ? SETUP_START : 0);
  const [repeat, setRepeat] = useState(false);
  const [created, setCreated] = useState(connecting);
  const [phase, setPhase] = useState<Phase>("form");
  const [recovering, setRecovering] = useState(false);

  const [username, setUsername] = useState(() => getStoredSession()?.user.username || "");
  const [email, setEmail] = useState(() => (connecting ? getStoredSession()?.user.email || "" : ""));
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [shapeChosen, setShapeChosen] = useState(false);
  const [bio, setBio] = useState("");
  const [apiKey, setApiKey] = useState("");

  const [showConfig, setShowConfig] = useState(false);
  const [supaUrl, setSupaUrl] = useState(existingCfg?.url ?? "");
  const [supaKey, setSupaKey] = useState(existingCfg?.anonKey ?? "");
  const [configured, setConfigured] = useState(Boolean(existingCfg));

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [syncError, setSyncError] = useState("");
  const [games, setGames] = useState<number | null>(null);
  const [steamSkipped, setSteamSkipped] = useState(false);
  const [ringClosed, setRingClosed] = useState(false);
  const finished = useRef(false);
  const shownAt = useRef(0);
  const primary = useRef<HTMLButtonElement>(null);
  const wasBusy = useRef(false);
  const [waiting, setWaiting] = useState(false);

  const sync = useSyncProgress(phase === "sync");
  const steam = useSteamSetup(created, (profile) => {
    // vindo das Configurações, o nome do perfil vale mais que o da sessão guardada
    if ((connecting || !username) && profile.name && profile.name !== "Jogador") setUsername(profile.name);
    if (profile.avatar) setAvatar(profile.avatar);
    if (profile.bio) setBio(profile.bio);
  });
  const orbit = useOrbitGames(created);
  const [screenRef, size] = useSize();

  const flow =
    mode === "signup" && !orbit.available
      ? { ...FLOWS.signup, steps: FLOWS.signup.steps.filter((id) => id !== "games") }
      : FLOWS[mode];
  const step = flow.steps[index];
  const locked = created ? SETUP_START : 0;

  function finish(target: string) {
    // "Entrar enquanto busca" deixa a sincronização viva: ela não pode navegar de novo.
    if (finished.current) return;
    finished.current = true;
    window.dispatchEvent(new Event("orbit-profile-updated"));
    notifyAuthChanged();
    if (onDone) onDone();
    else navigate(target, { replace: true });
  }

  // Quem entrou vê a saudação e segue sozinho: a espera conta do anel fechado, com um teto.
  useEffect(() => {
    if (phase !== "done" || mode !== "login") return;
    const id = setTimeout(() => finish("/"), WELCOME_MAX_MS);
    return () => clearTimeout(id);
  }, [phase, mode]);

  useEffect(() => {
    if (phase !== "done" || mode !== "login" || !ringClosed) return;
    const id = setTimeout(() => finish("/"), prefersReducedMotion() ? 600 : 1800);
    return () => clearTimeout(id);
  }, [phase, mode, ringClosed]);

  useLayoutEffect(() => {
    shownAt.current = performance.now();
  }, [mode, step, repeat, phase]);

  // Passos sem campo: o foco vai para o botão principal. Depois de um envio que
  // falhou (botão desligado perde o foco), volta para onde a pessoa responde.
  useEffect(() => {
    const returned = wasBusy.current && !busy;
    wasBusy.current = busy;
    if (phase !== "form" || busy) return;
    const noField = step === "games" || (step === "steam" && steam.ready && steam.locked);
    if (noField) return primary.current?.focus();
    if (!returned) return;
    const field = primary.current?.form?.querySelector<HTMLElement>('input:not([aria-hidden]), [role="radio"][tabindex="0"]');
    (field ?? primary.current)?.focus();
  }, [phase, step, busy, steam.ready, steam.locked]);

  useEffect(() => {
    if (phase !== "done" || mode !== "signup") return;
    let alive = true;
    listGames({ installedOnly: false, includeHidden: false, sort: "name" })
      .then((list) => {
        if (alive && Array.isArray(list)) setGames(list.length);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [phase, mode]);

  function goTo(next: number) {
    setError("");
    setNotice("");
    setRepeat(false);
    setIndex(next);
  }

  function switchMode(next: Mode) {
    setMode(next);
    goTo(0);
  }

  function startSync() {
    sync.reset();
    setPhase("sync");
  }

  function saveConfig() {
    setError("");
    setNotice("");
    try {
      saveSupabaseConfig({ url: supaUrl, anonKey: supaKey });
      setConfigured(true);
      setShowConfig(false);
      setNotice("Projeto Supabase configurado.");
    } catch (e) {
      setError(message(e));
    }
  }

  function hasConfig() {
    if (getSupabaseConfig()) return true;
    if (!supaUrl.trim() || !supaKey.trim()) {
      setShowConfig(true);
      setError("Configure a URL e a chave pública do seu projeto Supabase abaixo.");
      return false;
    }
    try {
      saveSupabaseConfig({ url: supaUrl, anonKey: supaKey });
      setConfigured(true);
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    }
  }

  async function signIn() {
    const session = await signInWithPassword(email, password);
    let name = session.user.username;
    try {
      const cloud = await fetchCloudProfile(session);
      name = cloud?.username || name;
      await updateProfile({ name, ...(cloud?.bio ? { bio: cloud.bio } : {}) });
    } catch {
      // best-effort
    }
    setUsername(name);
    window.dispatchEvent(new Event("orbit-profile-updated"));
    if (!isTauri()) return finish("/");
    startSync();
    try {
      await syncNow();
    } catch {
      // proceed even if remote API key isn't set
    }
    setPhase("done");
  }

  async function createAccount() {
    const res = await signUpWithPassword(email, password, username);
    if (res.session) {
      try {
        const cloud = await fetchCloudProfile(res.session);
        await updateProfile({ name: cloud?.username || res.session.user.username });
      } catch {
        // best-effort
      }
      window.dispatchEvent(new Event("orbit-profile-updated"));
      setCreated(true);
      goTo(SETUP_START);
    } else if (res.needsConfirmation) {
      setPassword("");
      setConfirm("");
      setPhase("confirm");
    }
  }

  async function saveProfile() {
    const name = username.trim();
    const patch = {
      ...(name ? { name } : {}),
      ...(avatar ? { avatar } : {}),
      ...(bio.trim() ? { bio: bio.trim() } : {}),
      ...(shapeChosen ? { avatarShape: steam.shape } : {}),
    };
    if (Object.keys(patch).length === 0) return;
    try {
      await updateProfile(patch);
      await saveCloudProfile({
        ...(name ? { username: name } : {}),
        ...(bio.trim() ? { bio: bio.trim() } : {}),
      });
    } catch {
      // best-effort
    }
  }

  async function leaveSteam(skip: boolean) {
    setError("");
    setSyncError("");
    await saveProfile();
    if (!skip && !steam.locked && !steam.selected.trim()) {
      setError("Selecione qual conta da Steam será a sua conta principal.");
      return;
    }
    setSteamSkipped(skip);
    setWaiting(true);
    const hasFolderStep = isTauri() && (await orbit.load());
    setWaiting(false);
    if (hasFolderStep) return goTo(index + 1);
    await search(!skip, false);
  }

  /** As gravações da Steam só acontecem aqui, quando a busca começa. */
  async function search(useSteam: boolean, useFolder: boolean) {
    setSyncError("");
    // sem isto o backend vincula sozinho a única conta deste PC
    if (!useSteam && !steam.locked) await skipLocalSteam().catch(() => {});
    if (!useSteam && !useFolder) return finish("/");
    startSync();
    try {
      if (useSteam) {
        const chosen = steam.selected.trim();
        if (apiKey.trim()) await setSecret("steamApiKey", apiKey.trim());
        if (!steam.locked && chosen) await setSettings({ steamId: chosen, steamLocked: true });
      }
      await syncNow();
      if (!isTauri()) return finish("/biblioteca");
      setPhase("done");
    } catch (e) {
      setSyncError(message(e));
    }
  }

  async function createAndSearch() {
    setError("");
    await orbit.create();
    await search(!steamSkipped, true);
  }

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  /** A mensagem do que falta no passo da vez, ou vazio. */
  function problem() {
    if (step === "name" && !username.trim()) return "Escolha um nome de usuário.";
    if (step === "email" && !email.trim()) return "Preencha e-mail e senha.";
    if (step === "email" && !email.includes("@")) return "Informe um e-mail válido.";
    if (step !== "password") return "";
    if (!password) return "Preencha e-mail e senha.";
    if (mode === "signup" && password.length < 6) return "A senha precisa ter pelo menos 6 caracteres.";
    if (repeat && password !== confirm) return "As senhas não coincidem.";
    return "";
  }

  const tooSoon = () => performance.now() - shownAt.current < SETTLE_MS;
  /** O segundo clique de um clique duplo cai no botão do passo novo. */
  const doubled = (e: MouseEvent) => e.detail > 1 && performance.now() - shownAt.current < DOUBLE_CLICK_MS;
  const stray = (e: MouseEvent) => doubled(e) || tooSoon();

  function onSubmitClick(e: MouseEvent) {
    if (doubled(e)) e.preventDefault();
  }

  // Enter segurado não atravessa os passos.
  function onKeyDownCapture(e: KeyboardEvent) {
    if (e.key !== "Enter" || !e.repeat) return;
    e.preventDefault();
    e.stopPropagation();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || tooSoon()) return;
    setError("");
    setNotice("");
    const missing = problem();
    if (missing) return setError(missing);
    if (index === 0 && !hasConfig()) return;
    if (step === "password" && mode === "signup" && !repeat) return setRepeat(true);
    if (step === "password") {
      if (!hasConfig()) return;
      return void run(mode === "login" ? signIn : createAccount);
    }
    if (step === "steam") return void run(() => leaveSteam(false));
    if (step === "games") return void run(createAndSearch);
    goTo(index + 1);
  }

  async function chooseAvatar() {
    try {
      const path = await pickImage("avatar");
      if (path) setAvatar(path);
    } catch (e) {
      setError(String(e));
    }
  }

  function skipStep(e: MouseEvent) {
    if (stray(e)) return;
    if (step === "photo") return goTo(index + 1);
    if (step === "steam") return void run(() => leaveSteam(true));
    void run(() => search(!steamSkipped, false));
  }

  async function chooseFolder() {
    setError("");
    try {
      await orbit.choose();
    } catch (e) {
      setError(message(e));
    }
  }

  function continueOffline() {
    setOfflineBypass(true);
    finish("/");
  }

  const ended = phase === "sync" || phase === "done";
  const degrees = flow.marks.slice(0, flow.steps.length);
  const marks = degrees.map((d) => degrees[0] - d);
  const answered = ended ? flow.steps.length : phase === "confirm" ? 0 : index;
  const last = marks[marks.length - 1];
  const scene = {
    start: degrees[0],
    target:
      phase === "done" ? 360
        : phase === "sync" ? last + (352 - last) * sync.progress
          : phase === "confirm" ? 0
            : marks[index],
    marks,
    done: answered,
    games:
      phase === "done" ? PLANET_GAMES
        : phase === "sync" ? Math.round(PLANET_GAMES * (1 - (1 - sync.progress) ** 1.6))
          : 0,
    ready: phase === "done",
    follow: ended,
  };

  const account = steam.info?.users?.find((u) => u.steamId === steam.selected);
  const starText: Record<StepId, string> = {
    name: username || "nome",
    email: email.trim() || "e-mail",
    password: "senha",
    photo: "foto",
    steam: steamSkipped ? "sem Steam" : account?.personaName || steam.selected || "sem Steam",
    games: orbit.folder ? "OrbitGames" : "sem pasta",
  };
  const stars: Star[] = flow.steps
    .map((id, i) => ({ step: id, index: i, degrees: degrees[i], text: starText[id], disabled: ended || busy || i < locked }))
    .filter((star) => phase !== "confirm" && star.index < answered && (!ended || star.step === "photo" || star.step === "games"));

  const asked = question(mode, step);
  const title = repeat ? "Digite a senha de novo" : asked.title;
  const hint = repeat ? "Só para ter certeza." : asked.hint;
  const canBack = repeat || (index > 0 && index - 1 >= locked);
  const submitLabel =
    waiting ? "Um momento…"
      : busy && step === "password" ? (mode === "login" ? "Entrando…" : "Criando conta…")
      : step === "games" && !orbit.folder ? "Criar e buscar meus jogos"
        : index < flow.steps.length - 1 ? "Continuar"
          : mode === "login" ? "Entrar"
            : "Buscar meus jogos";

  const welcome = username ? `Que bom te ver, ${username}` : "Que bom te ver";
  const counted = games === null ? "" : ` ${games} ${games === 1 ? "jogo" : "jogos"} na sua Biblioteca.`;
  const announcement =
    phase === "sync" ? (syncError ? "" : `Ligando seus jogos. ${PHASE_TEXT[sync.info.phase]}.`)
      : phase === "done" ? (mode === "login" ? welcome : "Seu Orbit está pronto." + counted)
        : phase === "form" ? notice || (step === "steam" && !steam.ready ? "Procurando contas da Steam neste PC." : "")
          : "";

  return (
    <main className="auth" ref={screenRef} onKeyDownCapture={onKeyDownCapture}>
      {/* sempre montada: o leitor só anuncia o que muda dentro de uma região que já existe */}
      <p className="auth-sr" role="status">{announcement}</p>
      <div className="auth-drag" data-tauri-drag-region>
        <WindowControls floating />
      </div>
      <AuthSky scene={scene} onClosed={() => setRingClosed(true)} />
      <img className="auth-logo" src={logo} alt="Orbit" />
      <RingStars stars={stars} size={size} avatar={avatar} shape={steam.shape} onPick={goTo} />

      {phase === "confirm" && (
        <div className="auth-panel">
          <h1>Confirme seu e-mail</h1>
          <p className="auth-hint">Mandamos um link para você. Abra o link e volte aqui para entrar.</p>
          <div className="auth-actions">
            <Button
              variant="accent"
              autoFocus
              onClick={() => {
                setPhase("form");
                switchMode("login");
              }}
            >
              Já confirmei
            </Button>
          </div>
        </div>
      )}

      {phase === "sync" &&
        (syncError ? (
          <SyncError
            message={syncError}
            onBack={mode === "signup" ? () => { setSyncError(""); setPhase("form"); } : undefined}
            onLibrary={() => finish("/biblioteca")}
          />
        ) : (
          <Searching progress={sync.progress} info={sync.info} onSkip={() => finish(mode === "login" ? "/" : "/biblioteca")} />
        ))}

      {phase === "done" && (mode === "login" ? <Welcome name={username} /> : <Ready games={games} onOpen={() => finish("/biblioteca")} />)}

      {recovering && <RecoverPassword initialEmail={email} onBack={(value, changed) => {
        setRecovering(false);
        setEmail(value);
        setPassword("");
        goTo(0);
        if (changed) setNotice("Senha atualizada. Entre com a nova senha.");
      }} />}

      {phase === "form" && !recovering && (
        <form className={"auth-panel" + (showConfig ? " config" : "")} key={`${mode}-${step}-${repeat}`} onSubmit={submit} noValidate>
          <h1>{title}</h1>
          {hint && <p className="auth-hint">{hint}</p>}

          {step === "name" && (
            <BigInput aria-label="Nome de usuário" autoComplete="nickname" placeholder="Seu nome" value={username} onChange={(e) => setUsername(e.target.value)} />
          )}
          {step === "email" && (
            <BigInput aria-label="E-mail" type="email" autoComplete={mode === "login" ? "username" : "email"} placeholder="voce@exemplo.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          )}
          {step === "password" && (
            <>
              <input className="auth-sr" type="email" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden="true" />
              <PasswordInput
                key={repeat ? "repeat" : "password"}
                aria-label={repeat ? "Repita a senha" : "Senha"}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                placeholder={repeat ? "A mesma senha" : mode === "login" ? "Sua senha" : "Sua senha nova"}
                value={repeat ? confirm : password}
                onChange={(e) => (repeat ? setConfirm : setPassword)(e.target.value)}
                shown={showPass}
                onToggle={() => setShowPass((v) => !v)}
              />
            </>
          )}
          {step === "photo" && (
            <PhotoStep
              avatar={avatar}
              shape={steam.shape}
              bio={bio}
              onPick={() => void chooseAvatar()}
              onShape={(shape) => {
                steam.setShape(shape);
                setShapeChosen(true);
              }}
              onBio={setBio}
            />
          )}
          {step === "steam" && (
            <SteamStep
              ready={steam.ready}
              users={steam.info?.users ?? []}
              locked={steam.locked}
              selected={steam.selected}
              apiKey={apiKey}
              onSelect={(id) => {
                steam.setSelected(id);
                setError("");
              }}
              onApiKey={setApiKey}
            />
          )}

          {step === "games" && (
            <GamesStep suggestion={orbit.suggestion} folder={orbit.folder} disabled={busy} onOther={() => void chooseFolder()} />
          )}

          <ErrorLine message={error} />
          {notice && <p className="auth-hint">{notice}</p>}

          <div className="auth-actions">
            <Button ref={primary} type="submit" variant="accent" disabled={busy} onClick={onSubmitClick}>{submitLabel}</Button>
            {canBack && (
              <Button disabled={busy} onClick={() => (repeat ? goTo(index) : goTo(index - 1))}>Voltar</Button>
            )}
            {(step === "photo" || step === "steam" || (step === "games" && !orbit.folder)) && (
              <button type="button" className="auth-link" disabled={busy} onClick={skipStep}>
                Agora não
              </button>
            )}
          </div>

          {mode === "login" && (
            <button type="button" className="auth-link" disabled={busy} onClick={() => {
              if (hasConfig()) setRecovering(true);
            }}>Esqueci minha senha</button>
          )}

          {index === 0 && (
            <p className="auth-switch">
              {mode === "signup" ? "Já tem conta?" : "Ainda não tem conta?"}{" "}
              <button type="button" disabled={busy} onClick={() => switchMode(mode === "signup" ? "login" : "signup")}>
                {mode === "signup" ? "Entrar" : "Criar conta"}
              </button>
            </p>
          )}

          {index === 0 && (!configured || import.meta.env.DEV) && (
            <SupabaseBox
              open={showConfig}
              configured={configured}
              url={supaUrl}
              anonKey={supaKey}
              onToggle={() => setShowConfig((v) => !v)}
              onUrl={setSupaUrl}
              onKey={setSupaKey}
              onSave={saveConfig}
            />
          )}
        </form>
      )}

      {phase === "form" && !recovering && index === 0 && (
        <button type="button" className="auth-link auth-local" onClick={continueOffline}>
          Usar sem conta, só neste PC
        </button>
      )}
    </main>
  );
}
