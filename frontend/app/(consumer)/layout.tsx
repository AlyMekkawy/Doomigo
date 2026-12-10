"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Wingo } from "@/src/components/brand";
import { ConsumerShell } from "@/src/components/shells";
import { VerifyEmailBanner } from "@/src/components/layouts";
import { ButtonLink } from "@/src/components/ui";
import { homeFor, initials } from "@/src/lib/auth";
import { useSession, useUnreadCount } from "@/src/lib/session";
import styles from "./home.module.css";

export default function ConsumerLayout({ children }: { children: ReactNode }) {
  const isHome = usePathname() === "/";
  const router = useRouter();
  const { user, signOut } = useSession();
  const unreadCount = useUnreadCount(Boolean(user));

  // Staff have their own home (ACC-04): a signed-in admin or moderator who lands on / goes there.
  useEffect(() => {
    if (isHome && user && homeFor(user.role) !== "/") router.replace(homeFor(user.role));
  }, [isHome, user, router]);

  return (
    <ConsumerShell
      user={user ? { name: user.name, initials: initials(user.name), role: user.role } : user}
      unreadCount={unreadCount}
      onSignOut={async () => {
        await signOut();
        router.replace("/");
      }}
      hero={isHome ? (
        <div className={styles.hero}>
          <p className="dg-overline">A world of possibilities. One travel buddy.</p>
          <h1>Your next trip,<br />coming together.</h1>
          <p className={styles.intro}>
            Plan your days, find flights and stays, and read stories from other travelers.
          </p>
          {/* Guests sign up first; travelers go straight to their trips (C-11 creates new ones). */}
          <ButtonLink href={user ? "/trips" : "/register"} variant="primary" size="lg">Plan a trip</ButtonLink>
        </div>
      ) : undefined}
      heroArt={isHome ? <Wingo mood="welcoming" size={320} frame="postcard" priority /> : undefined}
    >
      {user && !user.emailVerified ? <VerifyEmailBanner /> : null}
      {children}
    </ConsumerShell>
  );
}
