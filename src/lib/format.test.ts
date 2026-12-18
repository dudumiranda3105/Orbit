import { expect, it } from "vitest";
import {
  formatHours,
  formatCount,
  relativeDay,
  formatPct,
  rarityLabel,
} from "./format";
it("formata números e datas em português", () => {
  expect(formatHours(45)).toBe("45 min");
  expect(formatHours(13800)).toBe("230 h");
  expect(formatCount(3412)).toBe("3.412");
  expect(formatCount(3412, true)).toBe("3,4 mil");
  expect(formatPct(4.1)).toBe("4,1%");
  expect(rarityLabel(20, "steam").rare).toBe(true);
  expect(rarityLabel(20.1, "steam").rare).toBe(false);
  const t = new Date(2026, 11, 15, 12).getTime() / 1000;
  expect(relativeDay(t, t)).toBe("hoje");
  expect(relativeDay(t, t + 86400)).toBe("ontem");
  expect(relativeDay(t, t + 172800)).toBe("terça, 15 de dezembro");
});
