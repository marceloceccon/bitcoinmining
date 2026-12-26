"use client";

import { useEffect } from "react";
import { useFarmStore } from "@/lib/store";
import { useForecastStore } from "@/lib/forecastStore";
import { decodeShare } from "@/lib/share";

/**
 * Restores the farm after mount (so the server and first client render agree):
 * a ?s= share link wins over the farm saved in this browser. Every page that
 * shows the farm calls it once.
 */
export function useRestoreFarm(): void {
  useEffect(() => {
    const url = new URL(window.location.href);
    const shared = url.searchParams.get("s");
    (async () => {
      const state = shared ? await decodeShare(shared) : null;
      if (state) {
        useFarmStore.getState().loadConfig(state.config);
        if (state.params) useForecastStore.getState().load(state.params, state.growthOverride ?? null);
        url.searchParams.delete("s");
        window.history.replaceState(null, "", url);
      } else {
        await useFarmStore.persist.rehydrate();
        await useForecastStore.persist.rehydrate();
      }
    })().catch(() => {
      // A broken saved state or blocked storage: keep the default farm.
    });
  }, []);
}
