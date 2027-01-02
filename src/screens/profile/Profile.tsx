import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PencilSimple, SignOut, HorizonRim, Button } from "../../ui";
import { signOut } from "../../lib/services/supabase";
import { getProfile, listGames, updateGame, type ProfileView } from "../../lib/services/api";
import { formatCount, sourceLabel } from "../../lib/utils/format";
import { media } from "../../lib/utils/media";
import { SourceIcon } from "../../components/shared/SourceIcon";
import { ProfileActivity } from "../../components/profile/ProfileActivity";
import { ProfileFavorites } from "../../components/profile/ProfileFavorites";
import { ProfileMap } from "../../components/profile/ProfileMap";
import { ProfileRecent } from "../../components/profile/ProfileRecent";
import { ProfileStage } from "../../components/profile/ProfileStage";
import { ProfileStats } from "../../components/profile/ProfileStats";
import { EditProfileDialog } from "./EditProfileDialog";
import "./Profile.css";

/** Altura em que a lateral gruda; igual ao `top` no CSS. */
const STICKY_TOP = 104;

type ProfileTab = "perfil" | "estatisticas";

const tabItems: { id: ProfileTab; label: string }[] = [
  { id: "perfil", label: "Perfil" },
  { id: "estatisticas", label: "Estatísticas" },
];

/** Os quatro números do topo e as abas, com a linha de luz que desliza. */
function Bar({
  counts,
  tab,
  onTab,
}: {
  counts: ProfileView["counts"];
  tab: ProfileTab;
  onTab: (tab: ProfileTab) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const index = tabItems.findIndex((t) => t.id === tab);
  const hours = Math.floor(counts.minutes / 60);
  const numbers = [
    [hours, hours === 1 ? "hora jogada" : "horas jogadas"],
    [counts.achievements, counts.achievements === 1 ? "conquista" : "conquistas"],
    [counts.games, counts.games === 1 ? "jogo" : "jogos"],
    [counts.complete, counts.complete === 1 ? "órbita fechada" : "órbitas fechadas"],
  ] as const;

  const onKeyDown = (e: KeyboardEvent) => {
    const count = tabItems.length;
    const next = {
      ArrowRight: (index + 1) % count,
      ArrowLeft: (index + count - 1) % count,
      Home: 0,
      End: count - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onTab(tabItems[next].id);
    list.current?.querySelectorAll("button")[next].focus();
  };

  return (
    <div className="pf-bar">
      <div className="pf-numbers">
        {numbers.map(([value, label]) => (
          <p key={label}>
            <b>{formatCount(value)}</b>
            <span>{label}</span>
          </p>
        ))}
      </div>
      <div
        ref={list}
        className="pf-tabs"
        role="tablist"
        style={{ "--pf-tab": index } as CSSProperties}
        onKeyDown={onKeyDown}
      >
        {tabItems.map((t) => (
          <button
            key={t.id}
            id={"pf-tab-" + t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="pf-panel"
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
        <i aria-hidden="true" />
      </div>
    </div>
  );
}

export function Profile() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState<ProfileTab>("perfil");
  const [editing, setEditing] = useState(false);
  const [brokenAvatar, setBrokenAvatar] = useState<string | null>(null);
  const [brokenBanner, setBrokenBanner] = useState<string | null>(null);
  const side = useRef<HTMLElement>(null);

  const { data: p, error, refetch } = useQuery({
    queryKey: ["profile"],
    queryFn: getProfile,
  });

  const {
    data: games,
    error: gamesError,
    refetch: refetchGames,
  } = useQuery({
    queryKey: ["profile-games"],
    queryFn: async () =>
      (await listGames({
        installedOnly: false,
        includeHidden: false,
        sort: "recent",
      })) ?? [],
    enabled: tab === "perfil" || editing,
  });

  const pinFavoriteMutation = useMutation({
    mutationFn: ({ gameId, rank }: { gameId: number; rank: number }) =>
      updateGame(gameId, { favoriteRank: rank }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["profile"] });
      void client.invalidateQueries({ queryKey: ["profile-games"] });
    },
  });

  // A lateral só gruda quando cabe inteira na janela.
  const loaded = Boolean(p);
  useEffect(() => {
    const el = side.current;
    const scroller = el?.closest<HTMLElement>(".app-window");
    if (!el || !scroller || typeof ResizeObserver === "undefined") return;
    const fit = () =>
      el.toggleAttribute("data-stick", el.offsetHeight + STICKY_TOP <= scroller.clientHeight);
    const observer = new ResizeObserver(fit);
    observer.observe(scroller);
    observer.observe(el);
    return () => observer.disconnect();
  }, [loaded, tab]);

  if (error) {
    return (
      <main className="empty-page">
        <p role="alert">{String(error)}</p>
        <Button onClick={() => refetch()}>
          Tentar de novo
        </Button>
      </main>
    );
  }
  if (!p) return <main className="empty-page">Carregando perfil…</main>;

  const bio = p.bio
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");

  const networks = [...new Set(p.accounts.map((k) => k === "steam_family" ? "steam" : k))]
    .filter((k) => k === "steam" || k === "epic" || k === "gog");

  const showAvatarImg = Boolean(p.avatar && brokenAvatar !== p.avatar);
  const showBannerImg = Boolean(p.banner && brokenBanner !== p.banner);
  const square = p.avatarShape === "square";

  return (
    <main id="perfil">
      <section className="prof-hero">
        {showBannerImg ? (
          <img
            className="prof-hero-art"
            src={media(p.banner)}
            alt=""
            onError={() => setBrokenBanner(p.banner)}
          />
        ) : (
          <div className="prof-hero-art fallback" aria-hidden="true" />
        )}

        <div className="prof-id">
          <HorizonRim
            shape={square ? "rounded" : "circle"}
            radius={square ? 38 : undefined}
            className={"prof-ava" + (square ? " square" : "")}
          >
            {showAvatarImg ? (
              <img
                src={media(p.avatar)}
                alt={p.name || "Sua foto"}
                onError={() => setBrokenAvatar(p.avatar)}
              />
            ) : (
              <div className="prof-ava-fallback">
                {(p.name || "J")[0]?.toUpperCase()}
              </div>
            )}
          </HorizonRim>

          <div className="prof-who">
            <h1>{p.name || "Jogador"}</h1>

            {networks.length > 0 && (
              <div className="prof-line">
                {networks.map((kind) => {
                  const name = p.accountNames?.[kind]?.trim();
                  const label = sourceLabel(kind);
                  return (
                    <span key={kind} className="prof-network" tabIndex={0}
                      role="img" aria-label={name ? `${label} · ${name}` : label}
                      data-tooltip={name || label}>
                      <span aria-hidden="true"><SourceIcon kind={kind} size={20} /></span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="prof-actions">
          <Button
            size="sm"
            variant="glass"
            className="prof-btn"
            onClick={() => setEditing(true)}
          >
            <PencilSimple size={16} />
            Editar perfil
          </Button>
          <Button
            size="sm"
            variant="glass"
            iconOnly
            className="prof-btn"
            title="Sair da conta"
            aria-label="Sair da conta"
            onClick={() => {
              void signOut().then(() => navigate("/entrar"));
            }}
          >
            <SignOut size={18} />
          </Button>
        </div>
      </section>

      <Bar counts={p.counts} tab={tab} onTab={setTab} />

      <div id="pf-panel" role="tabpanel" aria-labelledby={"pf-tab-" + tab}>
        {tab === "perfil" ? (
          <div className="pf-grid">
            <div className="pf-main">
              <div className="pf-lead">
                <button
                  type="button"
                  className={"pf-bio" + (bio ? "" : " empty")}
                  title={bio ? "Editar bio" : undefined}
                  onClick={() => setEditing(true)}
                >
                  {bio || "Escreva uma bio"}
                  <PencilSimple size={16} />
                </button>
                <ProfileStage playingNow={p.playingNow} recent={p.recent} />
              </div>
              <ProfileFavorites
                favorites={p.favorites}
                games={games}
                gamesError={gamesError}
                onRetry={() => void refetchGames()}
                onEdit={() => setEditing(true)}
                onPin={(gameId, rank) => pinFavoriteMutation.mutate({ gameId, rank })}
                pinning={pinFavoriteMutation.isPending}
                error={pinFavoriteMutation.error}
              />
              <ProfileActivity />
            </div>
            <aside className="pf-side" ref={side}>
              <ProfileMap days={p.activity90} />
              <ProfileRecent />
            </aside>
          </div>
        ) : (
          <ProfileStats />
        )}
      </div>

      {editing && (
        <EditProfileDialog
          profile={p}
          games={games ?? []}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            void client.invalidateQueries();
          }}
        />
      )}
    </main>
  );
}
