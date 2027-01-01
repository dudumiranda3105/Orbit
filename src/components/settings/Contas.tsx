import { useEffect, useState, type ReactNode } from "react";
import {
  Button,
  CheckCircle,
  ImageSquare,
  Joystick,
  LockSimple,
  PlugsConnected,
  WarningCircle,
} from "../../ui";
import { SourceIcon } from "../shared/SourceIcon";
import { SteamFamilyConnect } from "./SteamFamilyConnect";
import { ConfirmDialog } from "../shared/ConfirmDialog";
import { background } from "../../lib/utils/media";
import {
  openRetroPage,
  retroConnect,
  retroDisconnect,
  retroSync,
} from "../../lib/services/api";
import type { AccountStatus, AvatarShape, LocalSteamUser, Settings } from "../../lib/services/api";
import { Ok, Row, Section, type SectionId } from "./parts";

function Status({ account }: { account?: AccountStatus }) {
  if (!account) return <span className="so-mute">Verificando…</span>;
  if (account.state === "connected") return <Ok>{account.detail}</Ok>;
  if (account.state === "found") {
    return (
      <Ok>
        {account.detail.toLowerCase().startsWith("encontrado")
          ? account.detail
          : `Encontrado, ${account.detail}`}
      </Ok>
    );
  }
  if (account.state === "error") {
    return (
      <span className="so-err">
        <WarningCircle size={15} />
        {account.detail}
      </span>
    );
  }
  return <span className="so-mute">{account.detail}</span>;
}

/** Chave salva mostra "Trocar"; sem chave (ou trocando) mostra o campo. */
function KeyRow({
  title,
  desc,
  icon,
  saved,
  inputLabel,
  saveLabel,
  changeLabel,
  saving,
  onSave,
  extra,
}: {
  title: string;
  desc: string;
  icon: ReactNode;
  saved: boolean;
  inputLabel: string;
  saveLabel: string;
  changeLabel: string;
  saving: boolean;
  onSave: (value: string, done: () => void) => void;
  extra?: ReactNode;
}) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const showInput = !saved || editing;
  // Chave removida: o que estava digitado não vale mais.
  useEffect(() => {
    if (saved) return;
    setDraft("");
    setEditing(false);
  }, [saved]);
  return (
    <Row
      icon={icon}
      title={title}
      desc={desc}
      below={
        showInput && (
          <form
            className="so-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim()) return;
              onSave(draft.trim(), () => {
                setDraft("");
                setEditing(false);
              });
            }}
          >
            <input
              className="so-input"
              type="password"
              autoComplete="off"
              autoFocus={editing}
              aria-label={inputLabel}
              placeholder="Cole a chave aqui"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            {draft.trim() && (
              <Button type="submit" variant="accent" size="sm" aria-label={saveLabel} disabled={saving}>
                {saving ? "Salvando" : "Salvar"}
              </Button>
            )}
          </form>
        )
      }
    >
      {saved && (
        <>
          <Ok>Salva</Ok>
          {!editing && (
            <Button size="sm" aria-label={changeLabel} onClick={() => setEditing(true)}>
              Trocar
            </Button>
          )}
          {extra}
        </>
      )}
    </Row>
  );
}

/** Mensagem do contrato para chave recusada: só nesse caso outra chave resolve. */
const WRONG_KEY = "Usuário ou chave não conferem";

/** Sem conta mostra os campos; com conta, o estado dela e o que dá para fazer. */
function RetroRow({
  account,
  onChanged,
  onConnected,
  onDisconnected,
}: {
  account?: AccountStatus;
  onChanged: () => void;
  onConnected: () => void;
  onDisconnected: () => void;
}) {
  const [user, setUser] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<"connect" | "sync" | "disconnect" | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const connected = Boolean(account?.user);
  // Chave recusada com a conta ligada: dá para pôr outra sem desconectar.
  const [editing, setEditing] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const refused = connected && account?.state === "error" && account.detail === WRONG_KEY;
  const showForm = !connected || (refused && editing);
  // Uma vez basta: com o campo aberto o erro fica junto dele; senão, no estado da conta.
  const repeated = account?.state === "error" && account.detail === error;
  const shownError = repeated && !editing ? "" : error;
  const closeEdit = () => {
    setEditing(false);
    setKey("");
    setError("");
  };
  // O erro sumiu sozinho: não há mais chave para trocar.
  useEffect(() => {
    if (editing && !refused) closeEdit();
  }, [editing, refused]);
  const ready = Boolean(user.trim() && key.trim());

  async function run(kind: NonNullable<typeof busy>, task: () => Promise<unknown>, done: () => void) {
    setBusy(kind);
    setError("");
    try {
      await task();
      done();
    } catch (e) {
      setError(String(e));
      // a falha também muda o estado da conta
      if (kind === "sync") onChanged();
    } finally {
      setBusy(null);
    }
  }
  const openKeyPage = () => {
    setError("");
    void openRetroPage(null).catch((e) => setError(String(e)));
  };

  return (
    <Row
      icon={<Joystick size={24} />}
      title="RetroAchievements"
      desc="Conquistas de jogos retrô em emuladores."
      below={
        account && (showForm || shownError) ? (
          <>
            {showForm && (
              <form
                className="so-form so-retro"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!ready || busy) return;
                  void run("connect", () => retroConnect(user.trim(), key.trim()), () => {
                    closeEdit();
                    setCancelled(false);
                    onConnected();
                  });
                }}
              >
                <input
                  className="so-input"
                  autoComplete="off"
                  aria-label="Usuário"
                  placeholder="Usuário"
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                />
                <input
                  className="so-input"
                  type="password"
                  autoComplete="off"
                  autoFocus={editing}
                  aria-label="Chave da API"
                  placeholder="Chave da API"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
                {ready && (
                  <Button type="submit" variant="accent" size="sm" disabled={busy === "connect"}>
                    {busy === "connect" ? "Conectando" : "Conectar"}
                  </Button>
                )}
                <Button size="sm" onClick={openKeyPage}>
                  Onde achar a chave
                </Button>
                {editing && (
                  <Button
                    size="sm"
                    disabled={busy === "connect"}
                    onClick={() => {
                      closeEdit();
                      setCancelled(true);
                    }}
                  >
                    Cancelar
                  </Button>
                )}
              </form>
            )}
            {shownError && (
              <p className="so-err" role="alert">
                {shownError}
              </p>
            )}
          </>
        ) : null
      }
    >
      {(!account || connected || account.state === "error") && !(editing && repeated) && (
        <Status account={account} />
      )}
      {connected && (
        <>
          {refused && !editing && (
            <Button
              size="sm"
              autoFocus={cancelled}
              aria-label="Trocar chave do RetroAchievements"
              onClick={() => {
                setUser(account!.user!);
                setError("");
                setCancelled(false);
                setEditing(true);
              }}
            >
              Trocar chave
            </Button>
          )}
          <Button size="sm" disabled={busy !== null} onClick={() => void run("sync", retroSync, onChanged)}>
            {busy === "sync" ? "Sincronizando…" : "Sincronizar"}
          </Button>
          <Button size="sm" variant="danger" disabled={busy !== null} onClick={() => setConfirming(true)}>
            Desconectar
          </Button>
        </>
      )}
      {confirming && (
        <ConfirmDialog
          title="Desconectar o RetroAchievements?"
          text="O Orbit apaga a chave e a conta deste PC. Os jogos e conquistas já trazidos continuam aqui."
          confirmLabel="Desconectar"
          icon={<Joystick size={34} />}
          busy={busy === "disconnect"}
          onConfirm={() =>
            void run("disconnect", retroDisconnect, () => {
              closeEdit();
              onDisconnected();
            }).then(() => setConfirming(false))
          }
          onClose={() => setConfirming(false)}
        />
      )}
    </Row>
  );
}

export function Contas({
  active,
  settings,
  steam,
  users,
  avatarShape,
  profileDraft,
  onProfileDraft,
  savingProfile,
  onSaveProfile,
  unlinking,
  onUnlink,
  hasSteamKey,
  savingKey,
  onSaveKey,
  onRemoveKey,
  hasFamilyToken,
  onFamilyConnected,
  onFamilyDisconnected,
  hasGridKey,
  savingGrid,
  onSaveGrid,
  retro,
  onRetroChanged,
  onRetroDisconnected,
  onRetroConnected,
  orbitAccount,
}: {
  active: SectionId;
  settings: Settings;
  steam?: AccountStatus;
  users: LocalSteamUser[];
  avatarShape: AvatarShape;
  profileDraft: string | null;
  onProfileDraft: (value: string) => void;
  savingProfile: boolean;
  onSaveProfile: () => void;
  unlinking: boolean;
  onUnlink: () => void;
  hasSteamKey: boolean;
  savingKey: boolean;
  onSaveKey: (value: string, done: () => void) => void;
  onRemoveKey: () => void;
  hasFamilyToken: boolean;
  onFamilyConnected: () => void;
  onFamilyDisconnected: () => void;
  hasGridKey: boolean;
  savingGrid: boolean;
  onSaveGrid: (value: string, done: () => void) => void;
  retro?: AccountStatus;
  onRetroChanged: () => void;
  onRetroDisconnected: () => void;
  onRetroConnected: () => void;
  orbitAccount?: React.ReactNode;
}) {
  const linked = settings.steamLocked && settings.steamId;
  const lockedUser = users.find((u) => u.steamId === settings.steamId);
  const profile = profileDraft ?? settings.steamId ?? "";
  // Campo vazio depois de mexer também se salva: tira o perfil guardado.
  const clearing = !profile.trim() && profileDraft !== null && Boolean(settings.steamId);
  return (
    <Section id="contas" active={active} title="Contas e lojas" intro="De onde vêm seus jogos, conquistas e capas.">
      {orbitAccount}
      <Row
        icon={<SourceIcon kind="steam" size={24} />}
        title="Steam"
        desc="Jogos, horas e conquistas. Sincroniza sozinha."
      >
        <Status account={steam} />
      </Row>

      {linked ? (
        <div className="so-conta">
          <div
            className="so-conta-av"
            data-shape={avatarShape}
            style={background(lockedUser?.avatar ?? null)}
            aria-hidden="true"
          >
            {!lockedUser?.avatar && (lockedUser?.personaName[0] || "S")}
          </div>
          <div className="so-conta-text">
            <b>{lockedUser?.personaName || settings.steamId}</b>
            <p>Conta principal vinculada</p>
            <p>
              {lockedUser?.accountName ? `@${lockedUser.accountName}, ` : ""}
              {settings.steamId}
            </p>
          </div>
          <span className="so-lock">
            <LockSimple size={14} weight="fill" />
            Travada
          </span>
          <Button
            size="sm"
            variant="danger"
            aria-label="Desvincular conta"
            disabled={unlinking}
            onClick={onUnlink}
          >
            Desvincular
          </Button>
        </div>
      ) : (
        <div className="so-pick">
          {users.length > 0 && (
            <>
              <p className="so-mute">Selecione sua conta principal da Steam</p>
              <div className="so-users" role="radiogroup" aria-label="Contas Steam detectadas">
                {users.map((u) => {
                  const on = profile === u.steamId;
                  return (
                    <button
                      key={u.steamId}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      className="so-user"
                      onClick={() => onProfileDraft(u.steamId)}
                    >
                      <span
                        className="so-conta-av"
                        data-shape={avatarShape}
                        style={background(u.avatar)}
                        aria-hidden="true"
                      >
                        {!u.avatar && (u.personaName[0] || u.accountName[0] || "S")}
                      </span>
                      <span className="so-conta-text">
                        <b>{u.personaName || u.accountName}</b>
                        <span>
                          {u.accountName ? `@${u.accountName}, ` : ""}
                          {u.steamId}
                        </span>
                      </span>
                      {u.mostRecent && <span className="so-mute">Recente</span>}
                      {on && <CheckCircle size={20} weight="fill" />}
                    </button>
                  );
                })}
              </div>
              <p className="so-mute">
                <LockSimple size={14} weight="bold" /> Para trocar de conta depois, desvincule a
                conta atual.
              </p>
            </>
          )}
          <form
            className="so-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (profile.trim() || clearing) onSaveProfile();
            }}
          >
            <input
              className="so-input"
              aria-label="Perfil Steam"
              placeholder="ID, link ou nome do perfil"
              value={profile}
              onChange={(e) => onProfileDraft(e.target.value)}
            />
            {(profile.trim() || clearing) && (
              <Button type="submit" variant="accent" size="sm" disabled={savingProfile}>
                {savingProfile ? "Salvando" : clearing ? "Salvar perfil" : "Vincular conta"}
              </Button>
            )}
          </form>
        </div>
      )}

      <SteamFamilyConnect
        connected={hasFamilyToken}
        onConnected={onFamilyConnected}
        onDisconnected={onFamilyDisconnected}
      />

      <KeyRow
        icon={<PlugsConnected size={24} />}
        title="Chave da Steam Web API"
        desc="Só para incluir jogos que não estão instalados."
        saved={hasSteamKey}
        inputLabel="Chave da Steam Web API"
        saveLabel="Salvar chave da Steam"
        changeLabel="Trocar chave"
        saving={savingKey}
        onSave={onSaveKey}
        extra={
          <Button size="sm" variant="danger" aria-label="Remover chave" onClick={onRemoveKey}>
            Remover
          </Button>
        }
      />

      <KeyRow
        icon={<ImageSquare size={24} />}
        title="SteamGridDB"
        desc="Busca capas para jogos sem loja."
        saved={hasGridKey}
        inputLabel="Chave do SteamGridDB"
        saveLabel="Salvar SteamGridDB"
        changeLabel="Trocar chave do SteamGridDB"
        saving={savingGrid}
        onSave={onSaveGrid}
      />

      <RetroRow
        account={retro}
        onChanged={onRetroChanged}
        onConnected={onRetroConnected}
        onDisconnected={onRetroDisconnected}
      />
    </Section>
  );
}
