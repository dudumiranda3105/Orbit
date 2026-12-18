import { convertFileSrc } from "@tauri-apps/api/core";
export const media = (path?: string | null) =>
  path && /^[a-z]:/i.test(path) ? convertFileSrc(path) : path || undefined;
export const background = (path?: string | null) =>
  path ? { backgroundImage: "url(" + JSON.stringify(media(path)) + ")" } : {};
