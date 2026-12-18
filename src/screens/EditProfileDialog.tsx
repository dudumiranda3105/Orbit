import { useEffect, useRef, useState } from "react";
import { Plus, Trash, UploadSimple, X } from "@phosphor-icons/react";
import {
  pickImage,
  setSetup,
  updateGame,
  updateProfile,
  type GameCard,
  type ProfileView,
  type SetupItem,
} from "../lib/api";
import { background } from "../lib/media";
import { saveCloudProfile } from "../lib/supabase";

export const SETUP_ICON_OPTIONS = [
  { value: "cpu", label: "Processador" },
  { value: "graphics-card", label: "Placa de vídeo" },
  { value: "memory", label: "Memória" },
  { value: "hard-drives", label: "Armazenamento" },
  { value: "monitor", label: "Monitor" },
  { value: "game-controller", label: "Controle" },
  { value: "keyboard", label: "Teclado" },
  { value: "mouse", label: "Mouse" },
  { value: "headphones", label: "Áudio" },
] as const;

export function EditProfileDialog({
  profile,
  games,
  onClose,
  onSaved,
}: {
  profile: ProfileView;
  games: GameCard[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(profile.name);
  const [bio, setBio] = useState(profile.bio);
  const [avatar, setAvatar] = useState<string | null>(profile.avatar);
  const [banner, setBanner] = useState<string | null>(profile.banner);
  const [favIds, setFavIds] = useState<(number | "")[]>(() =>
    Array.from({ length: 5 }, (_, i) => profile.favorites[i]?.id ?? ""),
  );
  const [items, setItems] = useState<SetupItem[]>(() =>
    profile.setup.map((s) => ({ ...s })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const d = dialog.current!;
    if (d.showModal) d.showModal();
    else d.open = true;
    return () => d.close?.();
  }, []);

  async function chooseImage(target: "avatar" | "banner") {
    setError("");
    try {
      const path = await pickImage(target);
      if (path) {
        if (target === "avatar") setAvatar(path);
        else setBanner(path);
      }
    } catch (e) {
      setError(String(e));
    }
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await updateProfile({
        name: name.trim() || profile.name,
        bio: bio.trim(),
        avatar,
        banner,
      });
      await saveCloudProfile({
        username: name.trim() || profile.name,
        bio: bio.trim(),
      });

      const cleanedSetup = items
        .map((it) => ({
          icon: it.icon || "cpu",
          name: it.name.trim(),
          kind: it.kind.trim(),
        }))
        .filter((it) => it.name);
      await setSetup(cleanedSetup);

      // Atualiza favoritos apenas se houve mudança
      const initialIds = Array.from(
        { length: 5 },
        (_, i) => profile.favorites[i]?.id ?? "",
      );
      const favChanged = favIds.some((id, idx) => id !== initialIds[idx]);
      if (favChanged) {
        const oldSet = new Set(
          profile.favorites.map((g) => g.id),
        );
        const newRanks = new Map<number, number>();
        favIds.forEach((id, idx) => {
          if (typeof id === "number" && !newRanks.has(id)) {
            newRanks.set(id, idx + 1);
          }
        });
        for (const oldId of oldSet) {
          if (!newRanks.has(oldId)) {
            await updateGame(oldId, { favoriteRank: null });
          }
        }
        for (const [gameId, rank] of newRanks) {
          await updateGame(gameId, { favoriteRank: rank });
        }
      }

      onSaved();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="dlg edit-profile-dlg"
      aria-labelledby="edit-profile-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current && !busy) {
          const r = dialog.current.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          ) {
            onClose();
          }
        }
      }}
    >
      <button
        type="button"
        className="dismiss"
        aria-label="Fechar"
        onClick={onClose}
        disabled={busy}
      >
        <X />
      </button>
      <h2 id="edit-profile-title">Editar perfil</h2>
      <p>Personalize seu nome, imagens, bio, jogos favoritos e setup do PC.</p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={busy} className="edit-fields">
          <div className="field">
            <label htmlFor="pf-name">Nome</label>
            <input
              id="pf-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          <div className="edit-media-row">
            <div>
              <div className="lbl">Foto</div>
              <div className="edit-img-box">
                <div className="av edit-av" style={background(avatar)}>
                  {!avatar && (name[0] || "J")}
                </div>
                <button
                  type="button"
                  className="btn soft sm"
                  onClick={() => chooseImage("avatar")}
                >
                  <UploadSimple />
                  Escolher foto
                </button>
              </div>
            </div>
            <div style={{ flex: 1 }}>
              <div className="lbl">Banner</div>
              <div className="edit-img-box">
                <div className="edit-banner" style={background(banner)} />
                <button
                  type="button"
                  className="btn soft sm"
                  onClick={() => chooseImage("banner")}
                >
                  <UploadSimple />
                  Escolher banner
                </button>
              </div>
            </div>
          </div>

          <div className="field">
            <label htmlFor="pf-bio">Bio</label>
            <textarea
              id="pf-bio"
              rows={3}
              value={bio}
              placeholder="Fale um pouco sobre o que você joga"
              onChange={(e) => setBio(e.target.value)}
            />
          </div>

          {games.length > 0 && (
            <div className="edit-section">
              <h4>Jogos favoritos</h4>
              <div className="edit-fav-list">
                {favIds.map((val, idx) => (
                  <label key={idx} className="edit-fav-row">
                    <span>#{idx + 1}</span>
                    <select
                      aria-label={`Favorito posição ${idx + 1}`}
                      value={val}
                      onChange={(e) => {
                        const next = [...favIds];
                        next[idx] = e.target.value ? Number(e.target.value) : "";
                        setFavIds(next);
                      }}
                    >
                      <option value="">Nenhum</option>
                      {games.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="edit-section">
            <div className="hd" style={{ marginBottom: 8 }}>
              <h4>Setup</h4>
              <button
                type="button"
                className="btn soft sm"
                onClick={() =>
                  setItems((prev) => [
                    ...prev,
                    { icon: "cpu", name: "", kind: "" },
                  ])
                }
              >
                <Plus />
                Adicionar item
              </button>
            </div>
            <div className="edit-setup-list">
              {items.map((it, idx) => (
                <div key={idx} className="edit-setup-row">
                  <select
                    aria-label={`Ícone do item ${idx + 1}`}
                    value={it.icon}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx] = { ...next[idx], icon: e.target.value };
                      setItems(next);
                    }}
                  >
                    {SETUP_ICON_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder="Nome do componente"
                    value={it.name}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx] = { ...next[idx], name: e.target.value };
                      setItems(next);
                    }}
                  />
                  <input
                    placeholder="Tipo (ex.: Processador)"
                    value={it.kind}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx] = { ...next[idx], kind: e.target.value };
                      setItems(next);
                    }}
                  />
                  <button
                    type="button"
                    className="btn soft sm icon-only"
                    aria-label="Remover item"
                    onClick={() =>
                      setItems((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    <Trash size={15} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {error && <p role="alert">{error}</p>}
          <div className="actions">
            <button type="button" className="btn soft sm" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="btn acc sm">
              {busy ? "Salvando…" : "Salvar alterações"}
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
