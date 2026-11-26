"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { ACCOUNT_MENU, CONSUMER_FOOTER, CONSUMER_NAV, CONSUMER_TABS, isActive, ROLE_LABEL, type Role } from "@/src/config/navigation";
import { Icon } from "@/src/components/ui/Icon";
import { ButtonLink } from "@/src/components/ui/Button";
import { MenuList, Popover } from "@/src/components/ui/Popover";
import { LandscapeBand } from "@/src/components/brand/LandscapeBand";
import { Wordmark } from "@/src/components/brand/Wordmark";
import { SkipLink } from "./SkipLink";
import shell from "./Shell.module.css";
import styles from "./ConsumerShell.module.css";

export type ShellUser = { name: string; initials: string; role: Role };

export type ConsumerShellProps = {
  children: ReactNode;
  /** null = signed out. */
  user: ShellUser | null;
  /** Unread notifications for the bell and the Inbox tab. */
  unreadCount?: number;
  /** Optional preview list for the bell popover. Without it the bell links to /notifications. */
  notificationsPreview?: ReactNode;
  /** Home & section landings: content placed on the sky of a full landscape hero (e.g. heading + search). */
  hero?: ReactNode;
  /** Art standing on the hero field, e.g. <WingoHero>. */
  heroArt?: ReactNode;
  /** Long pages show the landscape footer band. */
  footer?: boolean;
  /** Called from the account menu. Wire to your sign-out handler. */
  onSignOut?: () => void;
};

/**
 * S1 · Consumer shell — guests and travelers browsing, planning and revisiting.
 * Header (sky + horizon) · main · optional footer band · phone bottom tabs (signed in).
 */
export function ConsumerShell({ children, user, unreadCount = 0, notificationsPreview, hero, heroArt, footer = true, onSignOut }: ConsumerShellProps) {
  const pathname = usePathname() ?? "/";
  const bar = (
    <div className={styles.bar}>
      <div className={styles.left}>
        <Wordmark onSky height={26} />
        <nav aria-label="Main" className={styles.nav}>
          {CONSUMER_NAV.map((n) => {
            const active = isActive(pathname, n.href);
            return (
              <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} className={cx(styles.navLink, active && styles.navActive)}>
                {n.label}
              </Link>
            );
          })}
        </nav>
      </div>
      <div className={styles.actions}>
        <Link href="/search" className={styles.iconLink} aria-label="Search"><Icon name="search" /></Link>
        {user ? (
          <>
            <Link href="/favourites" className={cx(styles.iconLink, styles.hideSm)} aria-label="Saved"><Icon name="heart" /></Link>
            {notificationsPreview ? (
              <Popover label="Notifications" trigger={(p) => (
                <button type="button" {...p} className={styles.iconLink} aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"}>
                  <Icon name="bell" />{unreadCount ? <span className={shell.count}>{unreadCount > 9 ? "9+" : unreadCount}</span> : null}
                </button>
              )}>
                {notificationsPreview}
                <Link href="/notifications" className={styles.seeAll}>See all notifications</Link>
              </Popover>
            ) : (
              <Link href="/notifications" className={styles.iconLink} aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"}>
                <Icon name="bell" />{unreadCount ? <span className={shell.count}>{unreadCount > 9 ? "9+" : unreadCount}</span> : null}
              </Link>
            )}
            <Popover label="Account" width={240} trigger={(p) => (
              <button type="button" {...p} className={styles.account} aria-label={`Account menu for ${user.name}`}>
                <span className={styles.avatar} aria-hidden="true">{user.initials}</span>
                <Icon name="chevronDown" size={16} />
              </button>
            )}>
              {(close) => (
                <>
                  <div className={styles.who}><strong>{user.name}</strong><span>{ROLE_LABEL[user.role]}</span></div>
                  <MenuList>
                    {ACCOUNT_MENU.map((m) => <li key={m.href}><Link href={m.href}><Icon name={m.icon} size={16} />{m.label}</Link></li>)}
                    {user.role !== "TRAVELER" ? <li><Link href="/manage"><Icon name="shield" size={16} />Open management</Link></li> : null}
                    {onSignOut ? <li><button type="button" onClick={() => { close(); onSignOut(); }}><Icon name="logout" size={16} />Sign out</button></li> : null}
                  </MenuList>
                </>
              )}
            </Popover>
          </>
        ) : (
          <>
            <ButtonLink href={`/sign-in?next=${encodeURIComponent(pathname)}`} variant="ghost" size="sm">Sign in</ButtonLink>
            <ButtonLink href="/register" variant="strong" size="sm" className={styles.hideSm}>Create account</ButtonLink>
          </>
        )}
      </div>
    </div>
  );

  return (
    <div className={cx(styles.shell, Boolean(user) && styles.withTabs)}>
      <SkipLink />
      {hero ? (
        <LandscapeBand as="header" variant="hero" art={heroArt}>
          {bar}
          <div className={styles.heroContent}>{hero}</div>
        </LandscapeBand>
      ) : (
        <LandscapeBand as="header" variant="strip" className={styles.compact}>{bar}</LandscapeBand>
      )}

      <main id="main" tabIndex={-1} className={shell.main}>{children}</main>

      {footer ? (
        <LandscapeBand as="footer" variant="footer">
          <div className={styles.footer}>
            <div className={styles.footerBrand}><Wordmark onSky height={22} /><p>Your travel buddy for booking, planning and exploring.</p></div>
            <nav aria-label="Footer" className={styles.footerCols}>
              {CONSUMER_FOOTER.map((c) => (
                <div key={c.label}><h2>{c.label}</h2><ul>{c.links.map((l) => <li key={l.href}><Link href={l.href}>{l.label}</Link></li>)}</ul></div>
              ))}
            </nav>
          </div>
        </LandscapeBand>
      ) : null}

      {user ? (
        <nav aria-label="Primary" className={styles.tabs}>
          {CONSUMER_TABS.map((t) => {
            const active = isActive(pathname, t.href);
            const showCount = t.countKey === "notifications" && unreadCount > 0;
            return (
              <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined} className={cx(styles.tab, active && styles.tabActive)}>
                <span className={styles.tabIcon}><Icon name={t.icon} />{showCount ? <span className={shell.count}>{unreadCount > 9 ? "9+" : unreadCount}</span> : null}</span>
                {t.label}
              </Link>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
