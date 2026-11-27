"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import { isActive, MANAGEMENT_NAV, ROLE_LABEL, type ManagementRole } from "@/src/config/navigation";
import { Icon } from "@/src/components/ui/Icon";
import { IconButton } from "@/src/components/ui/Button";
import { Dialog } from "@/src/components/ui/Dialog";
import { Wordmark } from "@/src/components/brand/Wordmark";
import { SkipLink } from "./SkipLink";
import shell from "./Shell.module.css";
import styles from "./ManagementShell.module.css";

export type Crumb = { label: string; href?: string };

export type ManagementShellProps = {
  children: ReactNode;
  role: ManagementRole;
  user: { name: string; initials: string };
  /** Airline or hotel name for moderators (replaces "{provider}" group labels). */
  providerName?: string;
  breadcrumbs?: Crumb[];
  /** Badge counts keyed by NavItem.countKey, e.g. { openReports: 4 }. */
  counts?: Record<string, number>;
  unreadCount?: number;
  /** Opens global search (Ctrl/⌘ K). Wire to your command palette. */
  onOpenSearch?: () => void;
  /** Shows a sign-out button in the top bar (ACC-06). */
  onSignOut?: () => void;
};

/**
 * S4 · Management shell — admins, airline moderators, hotel moderators.
 * Role-based midnight sidebar (≥1280 full · 1024–1279 icons · <1024 drawer) · top bar (breadcrumbs, Ctrl K, notifications) · content.
 * Nav visibility is UX only; the API enforces access.
 */
export function ManagementShell({ children, role, user, providerName, breadcrumbs = [], counts = {}, unreadCount = 0, onOpenSearch, onSignOut }: ManagementShellProps) {
  const pathname = usePathname() ?? "/manage";
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    if (!onOpenSearch) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); onOpenSearch(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onOpenSearch]);

  const nav = (variant: "rail" | "drawer") => (
    <nav aria-label="Management" className={cx(styles.nav, variant === "drawer" && styles.navDrawer)}>
      {MANAGEMENT_NAV[role].map((g, gi) => (
        <div key={gi} className={styles.group}>
          {g.label ? <span className={cx("dg-overline", styles.groupLabel)}>{g.label.replace("{provider}", providerName ?? ROLE_LABEL[role])}</span> : null}
          <ul>
            {g.items.map((it) => {
              const active = isActive(pathname, it.href);
              const count = it.countKey ? counts[it.countKey] : undefined;
              return (
                <li key={it.href}>
                  <Link href={it.href} aria-current={active ? "page" : undefined} className={cx(styles.item, active && styles.active)} title={it.label} onClick={() => setDrawer(false)}>
                    <Icon name={it.icon} size={20} />
                    <span className={styles.itemLabel}>{it.label}</span>
                    {count ? <span className={styles.count} aria-label={`${count} pending`}>{count}</span> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className={styles.shell}>
      <SkipLink />
      <aside className={styles.sidebar}>
        <div className={styles.brand}><Wordmark onSky height={22} href="/manage" /></div>
        {nav("rail")}
        <div className={styles.me}>
          <span className={styles.avatar} aria-hidden="true">{user.initials}</span>
          <span className={styles.meText}><strong>{user.name}</strong><span>{ROLE_LABEL[role]}</span></span>
        </div>
      </aside>

      <div className={styles.column}>
        <header className={styles.topbar}>
          <span className={styles.menuBtn}><IconButton icon="menu" label="Open navigation" onClick={() => setDrawer(true)} /></span>
          <nav aria-label="Breadcrumb" className={styles.crumbs}>
            <ol>
              {breadcrumbs.map((c, i) => (
                <li key={i}>
                  {c.href && i < breadcrumbs.length - 1 ? <Link href={c.href}>{c.label}</Link> : <span aria-current={i === breadcrumbs.length - 1 ? "page" : undefined}>{c.label}</span>}
                </li>
              ))}
            </ol>
          </nav>
          <div className={styles.tools}>
            {onOpenSearch ? (
              <button type="button" className={styles.search} onClick={onOpenSearch}>
                <Icon name="search" size={16} /><span className={styles.searchText}>Search bookings, users, refs…</span><kbd>Ctrl K</kbd>
              </button>
            ) : null}
            <Link href="/manage/notifications" className={styles.iconLink} aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"}>
              <Icon name="bell" />{unreadCount ? <span className={shell.count}>{unreadCount > 9 ? "9+" : unreadCount}</span> : null}
            </Link>
            <Link href="/" className={styles.iconLink} aria-label="Back to the Doomigo site"><Icon name="globe" /></Link>
            {onSignOut ? <IconButton icon="logout" label="Sign out" onClick={onSignOut} /> : null}
          </div>
        </header>
        <main id="main" tabIndex={-1} className={cx(shell.main, styles.main)}>{children}</main>
      </div>

      <Dialog open={drawer} onClose={() => setDrawer(false)} placement="left" title="Navigation" className={styles.drawer}>
        {nav("drawer")}
      </Dialog>
    </div>
  );
}
