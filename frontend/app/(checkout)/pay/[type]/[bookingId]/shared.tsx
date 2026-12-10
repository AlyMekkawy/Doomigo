"use client";

import { useEffect } from "react";
import { TransactionShell } from "@/src/components/shells";
import { EmptyState } from "@/src/components/brand";
import { Button, ButtonLink, type IconName } from "@/src/components/ui";
import type { PayType } from "./payment";
import styles from "./Pay.module.css";

export const STEPS: Record<PayType, string[]> = {
  flight: ["Passengers", "Seats", "Review", "Payment"],
  hotel: ["Rooms", "Review", "Payment"],
  "flight-change": ["Choose flight", "Review change", "Payment"],
};
/** Payment is the last step of every flow. */
export const lastStep = (type: PayType) => STEPS[type].length - 1;

/**
 * The page's content was replaced by an outcome: name the tab after it and move focus to its heading, so
 * it's read out instead of focus falling back to the body.
 */
function useStateHeading(title: string) {
  useEffect(() => {
    document.title = `${title} | Doomigo`;
    const heading = document.querySelector<HTMLElement>("#main h1");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.style.outline = "none"; // focused only to be read out: it isn't a control and Tab never reaches it
    window.scrollTo(0, 0); // not focus()'s own scroll, which would leave the heading under the sticky bar
    heading.focus({ preventScroll: true });
  }, [title]);
}

/** The heading of an outcome that isn't a StateScreen. */
export function OutcomeHeading({ title }: { title: string }) {
  useStateHeading(title);
  return <h1 className={styles.doneTitle}>{title}</h1>;
}

export type StateScreenProps = {
  type: PayType;
  icon: IconName;
  title: string;
  description: string;
  /** Phones: Back in the top bar, while there's a step to go back to. */
  backHref?: string;
} & ({ href: string; action: string; onRetry?: undefined } | { onRetry: () => void; href?: undefined; action?: undefined });

/**
 * A state that replaces the step inside the checkout shell. No mascot here (08-mascot). Phones have no
 * other way out of checkout, so "My bookings" is always offered.
 */
export function StateScreen({ type, icon, title, description, backHref, href, action, onRetry }: StateScreenProps) {
  useStateHeading(title);
  const main = onRetry ? <Button variant="primary" onClick={onRetry}>Try again</Button> : <ButtonLink href={href} variant="primary">{action}</ButtonLink>;
  return (
    <TransactionShell steps={STEPS[type]} current={lastStep(type)} backHref={backHref}>
      <EmptyState
        compact
        icon={icon}
        headingLevel={1}
        title={title}
        description={description}
        actions={
          <>
            {main}
            {href?.startsWith("/bookings") ? null : <ButtonLink href="/bookings" variant="ghost">My bookings</ButtonLink>}
          </>
        }
      />
    </TransactionShell>
  );
}

export function NotFound({ type }: { type: PayType }) {
  return <StateScreen type={type} icon="search" title="We can't find that booking" description="Check the link, or look for it in your bookings." href="/bookings" action="My bookings" />;
}
