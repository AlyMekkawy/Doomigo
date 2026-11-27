"use client";

import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Wingo } from "@/src/components/brand";
import { ConsumerShell } from "@/src/components/shells";
import { ButtonLink } from "@/src/components/ui";
import { useSession } from "@/src/lib/session";
import styles from "./home.module.css";

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

export default function ConsumerLayout({ children }: { children: ReactNode }) {
  const isHome = usePathname() === "/";
  const router = useRouter();
  const { user, signOut } = useSession();

  return (
    <ConsumerShell
      user={user ? { name: user.name, initials: initials(user.name), role: user.role } : null}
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
          {/* shortcut: guests sign up first; point at the new-itinerary route once it exists. */}
          <ButtonLink href="/register" variant="primary" size="lg">Plan a trip</ButtonLink>
        </div>
      ) : undefined}
      heroArt={isHome ? <Wingo mood="welcoming" size={320} frame="postcard" priority /> : undefined}
    >
      {children}
    </ConsumerShell>
  );
}
