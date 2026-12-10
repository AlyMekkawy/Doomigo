"use client";

import { ErrorState } from "@/src/components/layouts";

export default function ManageBookingsError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorState onRetry={retry} />;
}
