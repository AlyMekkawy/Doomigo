import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getSession } from "@/src/lib/session.server";

/**
 * F-03 · S5 workspace (itinerary planner, story editor): signed-in only. Each page renders its own
 * <WorkspaceShell title saveStatus actions …> because those differ per page; no second shell here.
 */
export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  // proxy.ts already sends guests to sign in; this catches a cookie that outlived its session.
  if (!(await getSession())) redirect("/sign-in?reason=expired");
  return children;
}
