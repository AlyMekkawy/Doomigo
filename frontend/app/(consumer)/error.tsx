"use client";

import { ErrorState } from "@/src/components/layouts";

export default function ConsumerError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorState onRetry={retry} scene="serverError" />;
}
