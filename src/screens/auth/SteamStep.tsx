import { useState, type KeyboardEvent } from "react";
import { Check, Key, LockSimple } from "../../ui";
import type { LocalSteamUser } from "../../lib/services/api";
import { media } from "../../lib/utils/media";
import { arrowPick, Field } from "./fields";

function Account({ user, checked, focus, onPick, onArrow }: {
  user: LocalSteamUser;
  checked: boolean;
  /** A única da lista que o Tab alcança. */
  focus: boolean;
  onPick: () => void;
  onArrow: (e: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const name = user.personaName || user.accountName;
  // Enter na conta já marcada avança, como nos outros passos.
  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "Enter" || !checked) return onArrow(e);
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
  return (
    <button type="button" role="radio" aria-checked={checked} autoFocus={focus} tabIndex={focus ? 0 : -1} onClick={onPick} onKeyDown={onKeyDown}>
      <span className="auth-account-photo">
        {user.avatar ? <img src={media(user.avatar)} alt="" /> : (name[0] || "S").toUpperCase()}
      </span>
      <span className="auth-account-text">
        <b>{name}</b>
        <small>{user.mostRecent ? "Usada por último neste PC" : "Também encontrada neste PC"}</small>
      </span>
      <i>{checked && <Check size={16} weight="bold" />}</i>
    </button>
  );
}

export function SteamStep({ ready, users, locked, selected, apiKey, onSelect, onApiKey }: {
  ready: boolean;
  users: LocalSteamUser[];
  locked: boolean;
  selected: string;
  apiKey: string;
  onSelect: (steamId: string) => void;
  onApiKey: (key: string) => void;
}) {
  // voltando de um erro, a chave já digitada continua à vista
  const [showKey, setShowKey] = useState(Boolean(apiKey));
  if (!ready) return <p className="auth-hint">Procurando contas da Steam neste PC.</p>;
  const linked = users.find((u) => u.steamId === selected);
  const focused = users.some((u) => u.steamId === selected) ? selected : users[0]?.steamId;
  return (
    <>
      {locked ? (
        <div className="auth-linked">
          <LockSimple size={20} weight="fill" />
          <span>
            <b>{linked?.personaName || selected}</b>
            <small>Conta principal vinculada</small>
          </span>
        </div>
      ) : (
        <div className="auth-steam">
          {users.length > 0 ? (
            <div className="auth-accounts" role="radiogroup" aria-label="Conta principal da Steam">
              {users.map((u, i) => (
                <Account
                  key={u.steamId}
                  user={u}
                  checked={u.steamId === selected}
                  focus={u.steamId === focused}
                  onPick={() => onSelect(u.steamId)}
                  onArrow={(e) => arrowPick(e, users.length, i, (next) => onSelect(users[next].steamId))}
                />
              ))}
            </div>
          ) : (
            <Field label="Perfil Steam principal (ID, link ou nome)" autoFocus placeholder="Ex.: 76561199078333878 ou link do perfil" value={selected} onChange={(e) => onSelect(e.target.value)} />
          )}
          <small>Você pode desvincular a conta nas Configurações.</small>
        </div>
      )}
      {showKey ? (
        <Field label="Chave da Steam Web API" icon={<Key size={18} />} type="password" placeholder="Cole sua chave" value={apiKey} onChange={(e) => onApiKey(e.target.value)} />
      ) : (
        <button type="button" className="auth-link" onClick={() => setShowKey(true)}>
          <Key size={17} />
          Tenho uma chave da Steam Web API
        </button>
      )}
    </>
  );
}
