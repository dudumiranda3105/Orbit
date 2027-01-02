import { invoke, isTauri } from "@tauri-apps/api/core";
import { useQuery } from "@tanstack/react-query";

type UpdateStatus =
  | { status: "unconfigured" }
  | { status: "current" }
  | { status: "available"; version: string };

export function useAppUpdate() {
  return useQuery({
    queryKey: ["app-update"],
    queryFn: () => invoke<UpdateStatus>("check_update"),
    enabled: isTauri(),
    staleTime: "static",
    refetchInterval: 6 * 60 * 60 * 1000,
  });
}
