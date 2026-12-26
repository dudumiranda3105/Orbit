// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { useSyncProgress } from "./useSyncProgress";
import { PHASE_TEXT } from "./SyncPanel";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
afterEach(cleanup);

it("a fase do RetroAchievements anda a barra e tem texto", () => {
  let emit: (e: { payload: unknown }) => void = () => {};
  vi.mocked(listen).mockImplementation(async (_name, cb) => {
    emit = cb as typeof emit;
    return () => {};
  });
  const { result } = renderHook(() => useSyncProgress(true));
  act(() => emit({ payload: { phase: "retro", done: 1, total: 2, error: null } }));
  expect(result.current.progress).toBeCloseTo(0.65);
  expect(PHASE_TEXT.retro).toBe("Buscando no RetroAchievements");
});
