"use client";

import { useEffect, useMemo, useState } from "react";
import type { FarmConfig } from "@/types";
import type { FarmReport } from "@/lib/farmReport";
import type { SiteLayout } from "./types";

export interface SiteModel {
  layout: SiteLayout;
  /** The scene in words, for assistive technology */
  description: string;
}

type Library = {
  layoutSite: typeof import("./layout").layoutSite;
  describeSite: typeof import("./describe").describeSite;
};

/**
 * The to-scale model of the current farm. The layout code and its dimension
 * tables are fetched on demand, so pages that show the model only after first
 * paint do not carry them in their first load.
 */
export function useSiteLayout(config: FarmConfig, report: FarmReport | null, enabled = true): SiteModel | null {
  const [library, setLibrary] = useState<Library | null>(null);
  useEffect(() => {
    if (!enabled || library) return;
    let live = true;
    void Promise.all([import("./layout"), import("./describe")]).then(([layout, describe]) => {
      if (live) setLibrary({ layoutSite: layout.layoutSite, describeSite: describe.describeSite });
    });
    return () => {
      live = false;
    };
  }, [enabled, library]);
  return useMemo(() => {
    if (!library || !report) return null;
    const layout = library.layoutSite(config, report);
    return { layout, description: library.describeSite(config, report, layout) };
  }, [library, config, report]);
}
