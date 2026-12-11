import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getSession } from "@/src/lib/session.server";

/**
 * F-03 · S5 workspace (itinerary planner, story editor): signed-in travelers only. Each page renders its own
 * <WorkspaceShell title saveStatus actions …> because those differ per page; no second shell here.
 */
export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  // proxy.ts already sends guests to sign in; this catches a cookie that outlived its session.
  const user = await getSession();
  if (!user) redirect("/sign-in?reason=expired");
  // The planner and story editor are a traveler's own (ACC-04): staff accounts go to their console.
  if (user.role !== "TRAVELER") redirect("/manage");
  return children;
}
