"use client";

import { ErrorState } from "@/src/components/layouts";

// Management: compact, no Wingo (08-mascot). The shell stays around it.
export default function ManageError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorState onRetry={retry} />;
}
