"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * The viewer's time zone, safe in server-rendered pages. The server and the first browser render use the
 * platform's zone (Egypt), so they print the same text; the browser's own zone follows right after.
 */
export function useViewerZone(): string {
  return useSyncExternalStore(subscribe, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => "Africa/Cairo");
}
