"use client";

import { ErrorState } from "@/src/components/layouts";

export default function WorkspaceError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorState onRetry={retry} scene="serverError" />;
}
