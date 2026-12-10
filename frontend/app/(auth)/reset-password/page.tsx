import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingState } from "@/src/components/layouts";
import { ResetPasswordFromQuery } from "./ResetPasswordForm";

export const metadata: Metadata = { title: "Set a new password | Doomigo" };

// A-05 · Static + Client Components (docs/RENDERING.md). Without ?token= or ?mode=temporary the page says
// the link expired, so until the browser reads them a neutral loading state stands in.
export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading" />}>
      <ResetPasswordFromQuery />
    </Suspense>
  );
}
