"use client";

import { ErrorState } from "@/src/components/layouts";

export default function EditFlightError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorState onRetry={retry} />;
}
