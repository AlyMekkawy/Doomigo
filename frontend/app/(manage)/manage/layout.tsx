import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { NoAccess } from "@/src/components/layouts";
import { getSession } from "@/src/lib/session.server";
import { ManageFrame } from "./ManageFrame";

/** F-03 · S4 management: staff only. Guests sign in (ACC-10); travelers get A10 "no access" (403). */
export default async function ManageLayout({ children }: { children: ReactNode }) {
  const user = await getSession();
  if (!user) {
    // proxy.ts already sends guests to sign in; this catches a cookie that outlived its session.
    const here = (await headers()).get("x-doomigo-path") ?? "/manage";
    redirect(`/sign-in?reason=expired&next=${encodeURIComponent(here)}`);
  }
  if (user.role === "TRAVELER") return <main id="main"><NoAccess /></main>;
  return <ManageFrame user={user}>{children}</ManageFrame>;
}
