export const DEFAULT_ACCENT = "#7b5cd6";

export interface AccentPalette {
  accent: string;
  accentText: string;
  accentHi: string;
  onAccent: "#111" | "#fff";
}

export function parseHex(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [123, 92, 214];
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  const c = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

function mixHex(a: string, b: string, weightB: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const w = Math.max(0, Math.min(1, weightB));
  return toHex(ar + (br - ar) * w, ag + (bg - ag) * w, ab + (bb - ab) * w);
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function accentPalette(
  rawAccent: string,
  theme: "dark" | "light" = "dark",
): AccentPalette {
  const normalized = /^#[0-9a-fA-F]{6}$/.test(rawAccent.trim())
    ? rawAccent.trim().toLowerCase()
    : DEFAULT_ACCENT;
  const lum = relativeLuminance(normalized);
  const onAccent: "#111" | "#fff" =
    ["#ffffff", "#fff", "#f2f2f2", "#10b981", "#f97316"].includes(normalized) ||
    lum > 0.55
      ? "#111"
      : "#fff";

  if (theme === "light") {
    const accentText =
      lum > 0.65
        ? "#3f3f46"
        : normalized === DEFAULT_ACCENT
          ? "#5f41be"
          : mixHex(normalized, "#000000", 0.2);
    const accentHi =
      lum > 0.65 ? "#d4d4d8" : mixHex(normalized, "#ffffff", 0.68);
    return { accent: normalized, accentText, accentHi, onAccent };
  }

  if (normalized === DEFAULT_ACCENT) {
    return {
      accent: DEFAULT_ACCENT,
      accentText: "#ab96f2",
      accentHi: "#e6dcff",
      onAccent: "#fff",
    };
  }

  const accentText =
    lum > 0.78 ? "#ffffff" : mixHex(normalized, "#ffffff", 0.36);
  const accentHi =
    lum > 0.78 ? "#ffffff" : mixHex(normalized, "#ffffff", 0.74);

  return { accent: normalized, accentText, accentHi, onAccent };
}

export function applyAccentVars(
  el: HTMLElement,
  accent: string,
  theme: "dark" | "light" = "dark",
): AccentPalette {
  const palette = accentPalette(accent, theme);
  el.style.setProperty("--accent", palette.accent);
  el.style.setProperty("--accent-text", palette.accentText);
  el.style.setProperty("--accent-hi", palette.accentHi);
  el.style.setProperty("--on-accent", palette.onAccent);
  return palette;
}
