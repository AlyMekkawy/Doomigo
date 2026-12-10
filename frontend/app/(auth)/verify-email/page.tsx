import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingState } from "@/src/components/layouts";
import { VerifyEmailFromQuery } from "./VerifyEmail";

export const metadata: Metadata = { title: "Verify your email | Doomigo" };

// A-03 · Static + Client Components (docs/RENDERING.md). What the page shows depends wholly on ?token=,
// so until the browser reads it a neutral loading state stands in, not a screen that could be wrong.
export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading" />}>
      <VerifyEmailFromQuery />
    </Suspense>
  );
}
