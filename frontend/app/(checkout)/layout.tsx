import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { VerifyEmailBanner } from "@/src/components/layouts";
import { getSession } from "@/src/lib/session.server";

/**
 * F-03 · S3 checkout: signed-in only. Each page renders its own <TransactionShell steps current …>
 * because the steps and summary differ per page; this layout adds no second shell.
 * ACC-02: booking needs a verified email, so unverified users see the banner above the flow.
 */
export default async function CheckoutLayout({ children }: { children: ReactNode }) {
  const user = await getSession();
  // proxy.ts already sends guests to sign in; this catches a cookie that outlived its session.
  if (!user) redirect("/sign-in?reason=expired");
  return (
    <>
      {user.emailVerified ? null : <VerifyEmailBanner />}
      {children}
    </>
  );
}
