"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { SiteFooter } from "./SiteFooter";
import { ACCOUNT_MENU, CONSUMER_NAV, CONSUMER_TABS, isActive, ROLE_LABEL, TRAVELER_NAV, type NavItem, type Role } from "@/src/config/navigation";
import { Icon } from "@/src/components/ui/Icon";
import { ButtonLink, IconButton } from "@/src/components/ui/Button";
import { Dialog } from "@/src/components/ui/Dialog";
import { MenuList, Popover } from "@/src/components/ui/Popover";
import { LandscapeBand } from "@/src/components/brand/LandscapeBand";
import { Wordmark } from "@/src/components/brand/Wordmark";
import { SkipLink } from "./SkipLink";
import shell from "./Shell.module.css";
import styles from "./ConsumerShell.module.css";

export type ShellUser = { name: string; initials: string; role: Role };

export type ConsumerShellProps = {
  children: ReactNode;
  /** null = signed out; undefined = not known yet (the account area stays empty rather than guess). */
  user: ShellUser | null | undefined;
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
  const [navigationOpen, setNavigationOpen] = useState(false);
  const navigationId = useId();
  // A traveler's own trips and bookings come first; staff manage theirs from /manage.
  const traveler = user?.role === "TRAVELER";
  const mine = traveler ? TRAVELER_NAV : [];
  // Staff read their notifications in the management console, not as a traveler.
  const inbox = traveler ? "/notifications" : "/manage/notifications";
  const navLink = (n: NavItem) => {
    const active = isActive(pathname, n.href);
    return (
      <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} className={cx(styles.navLink, active && styles.navActive)}>
        {n.label}
      </Link>
    );
  };
  const bar = (
    <div className={cx(styles.bar, mine.length > 0 && styles.navWide)}>
      <div className={styles.left}>
        <Wordmark onSky height={26} />
        <nav aria-label="Main" className={styles.nav}>
          {mine.length ? <div className={styles.navGroup}>{mine.map(navLink)}</div> : null}
          <div className={styles.navGroup}>{CONSUMER_NAV.map(navLink)}</div>
        </nav>
      </div>
      <div className={styles.actions}>
        <IconButton icon="menu" label="Open navigation" className={styles.mobileMenu} aria-expanded={navigationOpen} aria-controls={navigationId} aria-haspopup="dialog" onClick={() => setNavigationOpen(true)} />
        {user ? (
          <>
            {traveler ? <Link href="/favourites" className={cx(styles.iconLink, styles.hideSm)} aria-label="Saved"><Icon name="heart" /></Link> : null}
            {notificationsPreview && traveler ? (
              <Popover label="Notifications" trigger={(p) => (
                <button type="button" {...p} className={styles.iconLink} aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"}>
                  <Icon name="bell" />{unreadCount ? <span className={shell.count}>{unreadCount > 9 ? "9+" : unreadCount}</span> : null}
                </button>
              )}>
                {notificationsPreview}
                <Link href="/notifications" className={styles.seeAll}>See all notifications</Link>
              </Popover>
            ) : (
              <Link href={inbox} className={styles.iconLink} aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"}>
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
                    {/* A staff account has none of a traveler's own pages: only its console. */}
                    {traveler
                      ? ACCOUNT_MENU.map((m) => <li key={m.href}><Link href={m.href}><Icon name={m.icon} size={16} />{m.label}</Link></li>)
                      : <li><Link href="/manage"><Icon name="shield" size={16} />Open management</Link></li>}
                    {onSignOut ? <li><button type="button" onClick={() => { close(); onSignOut(); }}><Icon name="logout" size={16} />Sign out</button></li> : null}
                  </MenuList>
                </>
              )}
            </Popover>
          </>
        ) : user === null ? (
          <>
            <ButtonLink href={`/sign-in?next=${encodeURIComponent(pathname)}`} variant="ghost">Sign in</ButtonLink>
            <ButtonLink href="/register" variant="secondary" className={styles.hideSm}>Create account</ButtonLink>
          </>
        ) : (
          <span className={styles.accountPending} aria-hidden="true" />
        )}
      </div>
    </div>
  );

  return (
    <div className={cx(styles.shell, traveler && styles.withTabs)}>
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

      <Dialog open={navigationOpen} onClose={() => setNavigationOpen(false)} title="Menu" placement="left">
        <nav id={navigationId} aria-label="Mobile main" className={styles.mobileNav}>
          {[mine, CONSUMER_NAV].filter((group) => group.length).map((group, i) => (
            <section key={i} aria-labelledby={`${navigationId}-${i}`}>
              <h2 id={`${navigationId}-${i}`} className="dg-overline">{group === mine ? "Your travel" : "Plan & explore"}</h2>
              {group.map((item) => (
                <Link key={item.href} href={item.href} aria-current={isActive(pathname, item.href) ? "page" : undefined} onClick={() => setNavigationOpen(false)}>
                  <Icon name={item.icon} />{item.label}
                </Link>
              ))}
            </section>
          ))}
          {user === null ? <ButtonLink href="/register" variant="secondary" onClick={() => setNavigationOpen(false)}>Create account</ButtonLink> : null}
        </nav>
      </Dialog>

      {footer ? (
        <SiteFooter />
      ) : null}

      {traveler ? (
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
