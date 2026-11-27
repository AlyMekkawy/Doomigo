"use client";

import { ErrorState } from "@/src/components/layouts";

// Checkout: no Wingo near money (08-mascot).
export default function CheckoutError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorState onRetry={retry} description="Nothing has been charged. Please try again in a moment." />;
}
