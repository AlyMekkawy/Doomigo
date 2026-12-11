"use client";

import { ButtonLink } from "@/src/components/ui";
import { useSession } from "@/src/lib/session";

/** Guests sign up first; signed-in travelers go straight to their trips. Client-side, so the home page stays static. */
export function StartPlanLink() {
  const { user } = useSession();
  return <ButtonLink href={user ? "/trips" : "/register"} variant="secondary">Start your own plan</ButtonLink>;
}
