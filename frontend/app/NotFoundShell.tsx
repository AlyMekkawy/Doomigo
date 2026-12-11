"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { ConsumerShell } from "@/src/components/shells";
import { initials } from "@/src/lib/auth";
import { useSession, useUnreadCount } from "@/src/lib/session";

/** The consumer header with the real session, for pages outside the (consumer) layout. */
export function NotFoundShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { user, signOut } = useSession();
  const unreadCount = useUnreadCount(Boolean(user));
  return (
    <ConsumerShell
      user={user ? { name: user.name, initials: initials(user.name), role: user.role } : user}
      unreadCount={unreadCount}
      onSignOut={async () => {
        await signOut();
        router.replace("/");
      }}
    >
      {children}
    </ConsumerShell>
  );
}
