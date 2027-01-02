import { useEffect, useState } from "react";
import { detectSteam, getProfile, getSettings, type AvatarShape, type ProfileView, type SteamDetection } from "../../lib/services/api";

/** O que a configuração inicial precisa saber do PC: contas da Steam e o perfil que já existe. */
export function useSteamSetup(active: boolean, onProfile: (profile: ProfileView) => void) {
  const [ready, setReady] = useState(false);
  const [info, setInfo] = useState<SteamDetection | null>(null);
  const [selected, setSelected] = useState("");
  const [locked, setLocked] = useState(false);
  const [shape, setShape] = useState<AvatarShape>("round");

  useEffect(() => {
    if (!active) return;
    let alive = true;
    void Promise.all([
      detectSteam().catch(() => null),
      getSettings().catch(() => null),
      getProfile().catch(() => null),
    ]).then(([found, settings, profile]) => {
      if (!alive) return;
      if (found) setInfo(found);
      const isLocked = Boolean(settings?.steamLocked && settings?.steamId);
      setLocked(isLocked);
      const users = found?.users ?? [];
      const saved = settings?.steamId;
      if (saved && (isLocked || users.some((u) => u.steamId === saved))) setSelected(saved);
      else if (users.length === 1) setSelected(users[0].steamId);
      else if (users.length === 0 && found?.steamId) setSelected(found.steamId);
      // com várias contas, um salvo que não está na lista não é escolha
      else if (saved && users.length === 0) setSelected(saved);
      if (profile) {
        if (profile.avatarShape) setShape(profile.avatarShape);
        onProfile(profile);
      }
      setReady(true);
    });
    return () => {
      alive = false;
    };
    // só quando a configuração começa
  }, [active]);

  return { ready, info, selected, setSelected, locked, shape, setShape };
}
