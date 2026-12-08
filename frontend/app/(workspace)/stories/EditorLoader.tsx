"use client";

import dynamic from "next/dynamic";
import { LoadingState } from "@/src/components/layouts";

// Browser only: the editor restores the tab's unsaved copy (sessionStorage) on its first render,
// which the server can't see. Rendering it on the server would show different text than the browser.
export const StoryEditor = dynamic(() => import("./StoryEditor").then((m) => m.StoryEditor), {
  ssr: false,
  loading: () => <LoadingState label="Opening the editor" />,
});
