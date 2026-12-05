"use client";

import { ErrorState } from "@/src/components/layouts";

export default function ContentReportsError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorState onRetry={retry} />;
}
