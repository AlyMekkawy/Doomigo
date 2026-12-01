"use client";

import { ErrorState } from "@/src/components/layouts";

export default function NewFlightError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorState onRetry={retry} />;
}
