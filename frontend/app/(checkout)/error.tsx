"use client";

import { ErrorState } from "@/src/components/layouts";

// Checkout: no Wingo near money (08-mascot). This also covers the pages after Pay, so it can't say nothing was charged.
export default function CheckoutError({ retry }: { error: unknown; retry: () => void }) {
  return <ErrorState onRetry={retry} description="Something went wrong on our side. If you've just paid, check your bookings before paying again." />;
}
