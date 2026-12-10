import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { Wingo } from "@/src/components/brand/Wingo";
import { Wordmark } from "@/src/components/brand/Wordmark";
import { SkipLink } from "./SkipLink";
import shell from "./Shell.module.css";
import styles from "./AuthShell.module.css";

export type AuthShellProps = {
  children: ReactNode;
  /** One line of value on the brand panel. */
  tagline?: string;
  /** Where "Back to Doomigo" goes. */
  backHref?: string;
};

/**
 * S2 · Authentication shell — sign in, register, verify, forgot/reset password.
 * Brand panel (landscape + Wingo postcard) · one centred form column (put an <AuthCard> in it).
 */
export function AuthShell({ children, tagline = "Every trip starts on paper.", backHref = "/" }: AuthShellProps) {
  return (
    <div className={styles.shell}>
      <SkipLink />
      <aside className={styles.panel} aria-label="Doomigo">
        <div className={styles.panelContent}>
          <Wordmark onSky height={26} />
          <p className={styles.tagline}>{tagline}</p>
          <p className={styles.sub}>Flights, hotels, itineraries and stories — one account.</p>
        </div>
        <Image src="/brand/landscape.jpg" alt="" aria-hidden="true" width={2880} height={1040} sizes="45vw" className={styles.scape} priority />
        <div className={styles.wingo}><Wingo mood="welcoming" frame="postcard" size={160} /></div>
      </aside>
      <div className={styles.side}>
        <div className={styles.top}><Link href={backHref}>← Back to Doomigo</Link></div>
        <main id="main" tabIndex={-1} className={`${shell.main} ${styles.main}`}>{children}</main>
        <footer className={styles.legal}>
          <Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><Link href="/accessibility">Accessibility</Link>
        </footer>
      </div>
    </div>
  );
}
