import { describe, expect, it } from "vitest";
import {
  formatHours,
  formatCount,
  relativeDay,
  formatPct,
  rarityLabel,
  sourceLabel, unlockOrigin, playTime,
} from "./format";
it("formata números e datas em português", () => {
  expect(formatHours(45)).toBe("45 min");
  expect(formatHours(13800)).toBe("230 h");
  expect(formatCount(3412)).toBe("3.412");
  expect(formatCount(3412, true)).toBe("3,4 mil");
  expect(formatPct(4.1)).toBe("4,1%");
  expect(rarityLabel(20, "steam").rare).toBe(true);
  expect(rarityLabel(20.1, "steam").rare).toBe(false);
  expect(rarityLabel(4.1, "emu")).toEqual({ text: "Rara, 4,1% dos jogadores", rare: true });
  expect(rarityLabel(null, "emu").text).toBe("Sem estatística global");
  const t = new Date(2026, 11, 15, 12).getTime() / 1000;
  expect(relativeDay(t, t)).toBe("hoje");
  expect(relativeDay(t, t + 86400)).toBe("ontem");
  expect(relativeDay(t, t + 172800)).toBe("terça, 15 de dezembro");
});

describe("unlockOrigin", () => {
  const at = (d: number) => new Date(2026, 11, d, 12).getTime() / 1000;
  const two = (emu: number) =>
    unlockOrigin({
      origin: "steam",
      origins: [
        { origin: "steam", unlockedAt: at(25) },
        { origin: "emu", unlockedAt: emu },
      ],
    });

  it("diz onde a conquista foi pega", () => {
    expect(unlockOrigin({ origin: "emu" })).toEqual({ text: "Conquista pega no Orbit", before: null });
    expect(unlockOrigin({ origin: "steam" }).text).toBe("Conquista pega na Steam");
    expect(unlockOrigin({ origin: "gog" }).text).toBe("Conquista pega na GOG");
  });

  it("com duas origens, só diz Antes quando a outra data é anterior", () => {
    expect(two(at(24))).toEqual({
      text: "Conquista pega na Steam, em 25/12/2026",
      before: "Antes, no Orbit, em 24/12/2026",
    });
    expect(two(at(26)).before).toBe("Também no Orbit, em 26/12/2026");
    expect(two(at(25)).before).toBe("Também no Orbit, em 25/12/2026");
    expect(two(0).before).toBe("Também no Orbit");
    const unknown = unlockOrigin({
      origin: "steam",
      origins: [
        { origin: "steam", unlockedAt: 0 },
        { origin: "emu", unlockedAt: at(24) },
      ],
    });
    expect(unknown.text).toBe("Conquista pega na Steam");
  });
});

it("chama o save de jogo de PC de Sem loja e o retrô de Emulador", () => {
  expect(sourceLabel("emu")).toBe("Sem loja");
  expect(sourceLabel("retro")).toBe("Emulador");
  expect(unlockOrigin({ origin: "retro" }).text).toBe("Conquista pega no RetroAchievements");
});

it("só esconde o tempo do jogo que é só retrô e não tem minutos", () => {
  expect(playTime({ sources: ["retro"], minutes: 0 })).toBe("");
  expect(playTime({ sources: ["retro"], minutes: 90 })).toBe("1 h");
  expect(playTime({ sources: ["steam"], minutes: 0 })).toBe("0 min");
  expect(playTime({ sources: [], minutes: 0 })).toBe("0 min");
});
