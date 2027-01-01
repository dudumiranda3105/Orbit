import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button, GameController, MagnifyingGlass, Plus, SkyDialog, UploadSimple, X } from "../../ui";
import {
  pickImage,
  updateGame,
  updateProfile,
  type AvatarShape,
  type GameCard,
  type ProfileView,
} from "../../lib/services/api";
import { media } from "../../lib/utils/media";
import { saveCloudProfile, syncOrbitAvatarToDiscord } from "../../lib/services/supabase";
import { useCoverSrc } from "../../components/games/useCoverSrc";
import "./EditProfileDialog.css";

const norm = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Jogos do seletor desenhados por vez: com centenas, a grade inteira trava. */
const PAGE = 60;

const SHAPES: [AvatarShape, string][] = [
  ["round", "Redonda"],
  ["square", "Quadrada"],
];

function Art({ game }: { game: GameCard }) {
  const { src, onError } = useCoverSrc(game);
  return src ? (
    <img src={media(src)} alt="" loading="lazy" decoding="async" onError={onError} />
  ) : (
    <span className="epf-noart">
      <GameController size={22} />
    </span>
  );
}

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
  const [name, setName] = useState(profile.name);
  const [bio, setBio] = useState(profile.bio);
  const [avatar, setAvatar] = useState<string | null>(profile.avatar);
  const [banner, setBanner] = useState<string | null>(profile.banner);
  const [shape, setShape] = useState<AvatarShape>(profile.avatarShape ?? "round");
  const [favIds, setFavIds] = useState<(number | null)[]>(() =>
    Array.from({ length: 5 }, (_, i) => profile.favorites[i]?.id ?? null),
  );
  const [activeSlot, setActiveSlot] = useState<number | null>(null);
  const [gameSearch, setGameSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shapes = useRef<HTMLDivElement>(null);
  const slots = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const gameById = useMemo(
    () => new Map([...profile.favorites, ...games].map((g) => [g.id, g])),
    [games, profile.favorites],
  );

  const filteredGames = useMemo(() => {
    const q = norm(gameSearch.trim());
    if (!q) return games;
    return games.filter((g) => norm(g.name).includes(q));
  }, [games, gameSearch]);

  const chosen = favIds.flatMap((id) => (id !== null && gameById.get(id)) || []);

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

  function onShapeKey(e: KeyboardEvent) {
    if (!/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
    e.preventDefault();
    const next = shape === "round" ? 1 : 0;
    setShape(SHAPES[next][0]);
    shapes.current?.querySelectorAll("button")[next].focus();
  }

  function pickSlot(slot: number | null) {
    setActiveSlot(slot);
    setGameSearch("");
    setLimit(PAGE);
  }

  function focusSlot(slot: number) {
    slots.current?.querySelectorAll<HTMLButtonElement>(".epf-slot-btn")[slot].focus();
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
    if (nextEmpty < 0) {
      pickSlot(null);
      focusSlot(slotIndex);
      return;
    }
    setActiveSlot(nextEmpty);
    // sem busca a lista fica onde está; com busca ela recomeça e o foco vai para o campo
    if (gameSearch) {
      setGameSearch("");
      setLimit(PAGE);
      search.current?.focus();
    }
  }

  function clearFavorite(slotIndex: number) {
    setFavIds((prev) => {
      const next = [...prev];
      next[slotIndex] = null;
      return next;
    });
    focusSlot(slotIndex);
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
        avatarShape: shape,
        banner,
      });
      const cloud = await saveCloudProfile({
        username: finalName,
        bio: finalBio,
      });
      if (avatar !== profile.avatar) {
        void syncOrbitAvatarToDiscord(true);
      }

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

  const initial = (name.trim()[0] || "J").toUpperCase();

  return (
    <SkyDialog labelledBy="edit-profile-title" busy={busy} onClose={onClose}>
      {(close) => (
        <div className="sky-grid">
          <div className="sky-left">
            <div className={"epf-card" + (shape === "square" ? " square" : "")}>
              <button
                type="button"
                className="epf-banner"
                aria-label="Trocar banner"
                aria-describedby="epf-banner-size"
                disabled={busy}
                onClick={() => void chooseImage("banner")}
              >
                {banner && <img src={media(banner)} alt="" decoding="async" />}
                <span className={"epf-over" + (banner ? "" : " always")}>
                  <b>
                    <UploadSimple size={24} />
                    Trocar banner
                  </b>
                  <span id="epf-banner-size">Recomendado: 1800 x 600 px</span>
                </span>
              </button>
              <button
                type="button"
                className="epf-photo"
                aria-label="Trocar foto"
                disabled={busy}
                onClick={() => void chooseImage("avatar")}
              >
                {avatar ? (
                  <img src={media(avatar)} alt="" decoding="async" />
                ) : (
                  <span className="epf-initial">{initial}</span>
                )}
                <span className={"epf-over" + (avatar ? "" : " always")}>
                  <UploadSimple size={22} />
                  Trocar foto
                </span>
              </button>
              <b className="epf-name">{name.trim() || "Seu nome"}</b>
              {bio.trim() && <p className="epf-bio">{bio}</p>}
              {chosen.length > 0 && (
                <div className={"epf-card-favs" + (chosen.length > 4 ? " five" : "")}>
                  {chosen.map((g) => (
                    <span key={g.id} title={g.name}>
                      <Art game={g} />
                    </span>
                  ))}
                </div>
              )}
            </div>
            <dl className="epf-sizes">
              <div>
                <dt>Foto recomendada</dt>
                <dd>512 x 512 px</dd>
              </div>
              <div>
                <dt>Banner recomendado</dt>
                <dd>1800 x 600 px</dd>
              </div>
              <div>
                <dt>Formatos</dt>
                <dd>JPG, PNG, WEBP</dd>
              </div>
            </dl>
          </div>

          <form
            className="sky-right"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <h2 id="edit-profile-title">Editar perfil</h2>
            <fieldset disabled={busy} className="sky-body">
              <div className="sky-field">
                <span id="epf-shape">Formato da foto</span>
                <div className="epf-shapes" role="radiogroup" aria-labelledby="epf-shape" ref={shapes} onKeyDown={onShapeKey}>
                  {SHAPES.map(([key, label]) => (
                    <button
                      type="button"
                      role="radio"
                      key={key}
                      data-shape={key}
                      aria-checked={shape === key}
                      tabIndex={shape === key ? 0 : -1}
                      onClick={() => setShape(key)}
                    >
                      {avatar ? <img src={media(avatar)} alt="" decoding="async" /> : <i aria-hidden="true" />}
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="sky-field">
                Nome
                <input value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
              <label className="sky-field">
                Bio
                <textarea
                  rows={3}
                  value={bio}
                  placeholder="Fale um pouco sobre o que você joga"
                  onChange={(e) => setBio(e.target.value)}
                />
              </label>

              {games.length > 0 && (
                <div className="sky-field" role="group" aria-labelledby="epf-favs">
                  <span id="epf-favs">Jogos favoritos</span>
                  <div className="epf-slots" ref={slots}>
                    {favIds.map((id, idx) => {
                      const game = id !== null ? gameById.get(id) : undefined;
                      return (
                        <div key={idx} className="epf-slot">
                          <button
                            type="button"
                            className="epf-slot-btn"
                            aria-label={`Favorito posição ${idx + 1}`}
                            aria-pressed={activeSlot === idx}
                            title={game?.name}
                            onClick={() => pickSlot(activeSlot === idx ? null : idx)}
                          >
                            {game ? <Art key={game.id} game={game} /> : <Plus size={20} />}
                            <em>{idx + 1}</em>
                          </button>
                          {game && (
                            <button
                              type="button"
                              className="epf-clear"
                              aria-label={`Remover favorito ${idx + 1}`}
                              onClick={() => clearFavorite(idx)}
                            >
                              <X size={12} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {activeSlot !== null && (
                    <div className="epf-picker">
                      <span>Escolhendo favorito {activeSlot + 1}</span>
                      <div className="epf-search">
                        <MagnifyingGlass size={16} />
                        <input
                          ref={search}
                          className="sky-input"
                          aria-label="Filtrar seus jogos"
                          placeholder="Filtrar seus jogos…"
                          value={gameSearch}
                          onChange={(e) => {
                            setGameSearch(e.target.value);
                            setLimit(PAGE);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.preventDefault();
                          }}
                          autoFocus
                        />
                      </div>
                      <div
                        className="epf-grid"
                        key={gameSearch}
                        onScroll={(e) => {
                          const el = e.currentTarget;
                          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200)
                            setLimit((n) => Math.min(n + PAGE, filteredGames.length));
                        }}
                      >
                        {filteredGames.slice(0, limit).map((g) => {
                          const rank = favIds.indexOf(g.id);
                          return (
                            <button
                              key={g.id}
                              type="button"
                              className="epf-pick"
                              aria-label={g.name}
                              aria-pressed={rank >= 0}
                              onClick={() => assignFavorite(activeSlot, g.id)}
                            >
                              <span className="epf-pick-art">
                                <Art game={g} />
                                {rank >= 0 && <em>{rank + 1}</em>}
                              </span>
                              <span className="epf-pick-name">{g.name}</span>
                            </button>
                          );
                        })}
                      </div>
                      {!filteredGames.length && <p>Nenhum jogo encontrado.</p>}
                    </div>
                  )}
                </div>
              )}
            </fieldset>
            {error && (
              <p role="alert" className="sky-error">
                {error}
              </p>
            )}
            <div className="sky-foot">
              <Button onClick={close} disabled={busy}>
                Cancelar
              </Button>
              <Button type="submit" variant="accent" disabled={busy}>
                {busy ? "Salvando…" : "Salvar alterações"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </SkyDialog>
  );
}
