"use client";

import { ErrorState } from "@/src/components/layouts";

export default function FlightManifestError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorState onRetry={retry} />;
}
