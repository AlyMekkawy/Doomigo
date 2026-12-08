"use client";

import { ErrorState } from "@/src/components/layouts";

/** C-17 · The profile couldn't be loaded. Try again re-renders the page; it's the only button here. */
export default function AccountSettingsError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorState
      onRetry={retry}
      scene="serverError"
      title="We couldn't load your settings"
      description="Something went wrong on our side. Please try again in a moment."
    />
  );
}
