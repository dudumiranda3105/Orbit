import { useEffect, useMemo, useRef, useState } from "react";
import {
  Cpu,
  CrownSimple,
  GameController,
  MagnifyingGlass,
  Plus,
  Trash,
  UploadSimple,
  X,
} from "../components/OrbitActionIcons";
import {
  detectPcSpecs,
  pickImage,
  setSetup,
  updateGame,
  updateProfile,
  type GameCard,
  type ProfileView,
  type SetupItem,
} from "../lib/api";
import { background } from "../lib/media";
import { saveCloudProfile, syncOrbitAvatarToDiscord } from "../lib/supabase";
import { coverCandidates } from "../components/Cover";
import { CustomSelect } from "../components/CustomSelect";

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

const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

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
  const [favIds, setFavIds] = useState<(number | null)[]>(() =>
    Array.from({ length: 5 }, (_, i) => profile.favorites[i]?.id ?? null),
  );
  const [activeSlot, setActiveSlot] = useState<number | null>(null);
  const [gameSearch, setGameSearch] = useState("");
  const [items, setItems] = useState<SetupItem[]>(() =>
    profile.setup.map((s) => ({ ...s })),
  );
  const [busy, setBusy] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const d = dialog.current!;
    if (d.showModal) d.showModal();
    else d.open = true;
    return () => d.close?.();
  }, []);

  const gameById = useMemo(
    () => new Map(games.map((g) => [g.id, g])),
    [games],
  );

  const filteredGames = useMemo(() => {
    const q = norm(gameSearch.trim());
    if (!q) return games;
    return games.filter((g) => norm(g.name).includes(q));
  }, [games, gameSearch]);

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

  function assignFavorite(slotIndex: number, gameId: number) {
    setFavIds((prev) => {
      const next = prev.map((id) => (id === gameId ? null : id));
      next[slotIndex] = gameId;
      return next;
    });
    const nextEmpty = favIds.findIndex(
      (id, idx) => idx > slotIndex && id === null,
    );
    setActiveSlot(nextEmpty >= 0 ? nextEmpty : null);
    setGameSearch("");
  }

  function clearFavorite(slotIndex: number) {
    setFavIds((prev) => {
      const next = [...prev];
      next[slotIndex] = null;
      return next;
    });
  }

  async function autoDetectSpecs() {
    if (detecting) return;
    setDetecting(true);
    setError("");
    try {
      const detected = await detectPcSpecs();
      if (!detected.length) {
        setError("Não foi possível detectar os componentes do PC.");
        return;
      }
      setItems((prev) => {
        const next = [...prev];
        for (const d of detected) {
          const idx = next.findIndex((it) => it.icon === d.icon);
          if (idx >= 0) next[idx] = d;
          else next.push(d);
        }
        return next;
      });
    } catch (e) {
      setError(String(e));
    } finally {
      setDetecting(false);
    }
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const finalName = name.trim() || profile.name;
      const finalBio = bio.trim();
      await updateProfile({
        name: finalName,
        bio: finalBio,
        avatar,
        banner,
      });
      const cloud = await saveCloudProfile({
        username: finalName,
        bio: finalBio,
      });
      if (avatar !== profile.avatar) {
        void syncOrbitAvatarToDiscord(true);
      }

      const cleanedSetup = items
        .map((it) => ({
          icon: it.icon || "cpu",
          name: it.name.trim(),
          kind:
            it.kind.trim() ||
            SETUP_ICON_OPTIONS.find((o) => o.value === (it.icon || "cpu"))
              ?.label ||
            "",
        }))
        .filter((it) => it.name);
      await setSetup(cleanedSetup);

      const initialIds = Array.from(
        { length: 5 },
        (_, i) => profile.favorites[i]?.id ?? null,
      );
      const favChanged = favIds.some((id, idx) => id !== initialIds[idx]);
      if (favChanged) {
        const oldSet = new Set(profile.favorites.map((g) => g.id));
        const newRanks = new Map<number, number>();
        favIds.forEach((id, idx) => {
          if (id !== null && !newRanks.has(id)) {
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

      if (cloud.ok) {
        onSaved();
      } else {
        // salvou no PC; deixa o diálogo aberto com o motivo para a nuvem
        window.dispatchEvent(new Event("orbit-profile-updated"));
        setError(cloud.error ?? "Não consegui salvar o perfil na nuvem.");
      }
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
      <div className="ep-header">
        <div>
          <h2 id="edit-profile-title">Editar perfil</h2>
          <p>Personalize sua identidade, banner, jogos favoritos e setup do PC.</p>
        </div>
        <button
          type="button"
          className="dismiss ep-close"
          aria-label="Fechar"
          onClick={onClose}
          disabled={busy}
        >
          <X size={20} />
        </button>
      </div>

      <form
        className="ep-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="ep-scroll">
        <fieldset disabled={busy} className="edit-fields ep-body">
          {/* Identidade: Preview integrado de Banner + Avatar */}
          <section className="ep-card">
            <div className="ep-hero-preview">
              <div className="edit-banner-card ep-banner" style={background(banner)}>
                <div className="ep-banner-scrim" />
                <button
                  type="button"
                  className="btn glass sm edit-banner-btn"
                  onClick={() => chooseImage("banner")}
                >
                  <UploadSimple size={16} />
                  Escolher banner
                </button>
              </div>
              <div className="ep-avatar-row">
                <div className="av ep-av-lg" style={background(avatar)}>
                  {!avatar && (name[0] || "J")}
                </div>
                <div className="ep-avatar-meta">
                  <strong>{name.trim() || "Seu perfil"}</strong>
                  <button
                    type="button"
                    className="btn soft sm"
                    onClick={() => chooseImage("avatar")}
                  >
                    <UploadSimple size={15} />
                    Escolher foto
                  </button>
                </div>
              </div>
            </div>

            <div className="ep-identity-fields">
              <div className="field">
                <label htmlFor="pf-name">Nome</label>
                <input
                  id="pf-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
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
            </div>
          </section>

          {games.length > 0 && (
            <section className="ep-card edit-section">
              <div className="ep-card-head">
                <h4>Jogos favoritos</h4>
                <span className="lbl">
                  Clique em uma posição para escolher a capa
                </span>
              </div>
              <div className="fav-slots">
                {favIds.map((gid, idx) => {
                  const chosen = gid !== null ? gameById.get(gid) : null;
                  const coverUrl = chosen ? coverCandidates(chosen)[0] : null;
                  const isPicking = activeSlot === idx;
                  return (
                    <div
                      key={idx}
                      className={
                        "fav-slot" +
                        (idx === 0 ? " first" : "") +
                        (isPicking ? " active" : "")
                      }
                    >
                      <button
                        type="button"
                        className="fav-slot-btn"
                        aria-label={`Favorito posição ${idx + 1}`}
                        onClick={() =>
                          setActiveSlot(isPicking ? null : idx)
                        }
                      >
                        <div
                          className={
                            "art fav-slot-art" + (!coverUrl ? " empty" : "")
                          }
                          style={background(coverUrl)}
                        >
                          {idx === 0 && (
                            <span className="slot-crown" title="Favorito #1">
                              <CrownSimple size={14} weight="fill" />
                            </span>
                          )}
                          <span className="slot-num">#{idx + 1}</span>
                          {!coverUrl && (
                            <span className="slot-empty">
                              <Plus size={18} />
                            </span>
                          )}
                        </div>
                        <span className="fav-slot-name">
                          {chosen ? chosen.name : "Escolher"}
                        </span>
                      </button>
                      {chosen && (
                        <button
                          type="button"
                          className="slot-clear"
                          aria-label={`Remover favorito ${idx + 1}`}
                          onClick={() => clearFavorite(idx)}
                        >
                          <X size={12} weight="bold" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {activeSlot !== null && (
                <div className="fav-picker">
                  <div className="fav-picker-head">
                    <span>Escolhendo favorito #{activeSlot + 1}</span>
                    <div className="fav-search">
                      <MagnifyingGlass size={16} />
                      <input
                        placeholder="Filtrar seus jogos…"
                        value={gameSearch}
                        onChange={(e) => setGameSearch(e.target.value)}
                        autoFocus
                      />
                    </div>
                  </div>
                  <div className="fav-picker-grid">
                    {filteredGames.map((g) => {
                      const coverUrl = coverCandidates(g)[0];
                      const selectedRank = favIds.indexOf(g.id);
                      return (
                        <button
                          key={g.id}
                          type="button"
                          className={
                            "fav-pick-card" +
                            (selectedRank >= 0 ? " picked" : "")
                          }
                          onClick={() => assignFavorite(activeSlot, g.id)}
                        >
                          <div
                            className={"art" + (!coverUrl ? " empty" : "")}
                            style={background(coverUrl)}
                          >
                            {!coverUrl && <GameController size={22} />}
                            {selectedRank >= 0 && (
                              <span className="slot-num">
                                #{selectedRank + 1}
                              </span>
                            )}
                          </div>
                          <span>{g.name}</span>
                        </button>
                      );
                    })}
                    {!filteredGames.length && (
                      <p className="empty-list">Nenhum jogo encontrado.</p>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="ep-card edit-section">
            <div className="ep-card-head">
              <h4>Setup</h4>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn soft sm"
                  disabled={detecting}
                  onClick={() => void autoDetectSpecs()}
                >
                  <Cpu size={16} />
                  {detecting ? "Detectando…" : "Detectar do PC"}
                </button>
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
                  <Plus size={16} />
                  Adicionar item
                </button>
              </div>
            </div>
            <div className="edit-setup-list">
              {items.map((it, idx) => (
                <div key={idx} className="edit-setup-row">
                  <CustomSelect
                    ariaLabel={`Ícone do item ${idx + 1}`}
                    value={it.icon}
                    options={SETUP_ICON_OPTIONS}
                    onChange={(icon) => {
                      const label =
                        SETUP_ICON_OPTIONS.find((o) => o.value === icon)
                          ?.label ?? "";
                      const next = [...items];
                      next[idx] = { ...next[idx], icon, kind: label };
                      setItems(next);
                    }}
                  />
                  <input
                    placeholder="Nome do componente"
                    value={it.name}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx] = { ...next[idx], name: e.target.value };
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
                    <Trash size={16} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </fieldset>
        </div>

        <div className="ep-footer">
          {error ? <p role="alert" className="ep-error">{error}</p> : <span />}
          <div className="actions ep-actions">
            <button type="button" className="btn soft sm" onClick={onClose} disabled={busy}>
              Cancelar
            </button>
            <button type="submit" className="btn acc sm" disabled={busy}>
              {busy ? "Salvando…" : "Salvar alterações"}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
