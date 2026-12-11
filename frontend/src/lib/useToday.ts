"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** The viewer's own date as YYYY-MM-DD. */
const localToday = () => new Date().toLocaleDateString("en-CA");

/**
 * Today's date for a `min` attribute, safe in server-rendered pages: the server has no viewer, so it
 * (and the first browser render) answer "" (no minimum), and the browser's own date follows right after.
 * Computing it in render instead would print the server's date, which differs from the viewer's near midnight.
 */
export function useToday(): string {
  return useSyncExternalStore(subscribe, localToday, () => "");
}
