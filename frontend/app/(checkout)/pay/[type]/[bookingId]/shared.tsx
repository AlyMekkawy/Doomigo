"use client";

import { TransactionShell } from "@/src/components/shells";
import { EmptyState } from "@/src/components/brand";
import { ButtonLink, type IconName } from "@/src/components/ui";
import type { PayType } from "./payment";

export const STEPS: Record<PayType, string[]> = {
  flight: ["Passengers", "Seats", "Review", "Payment"],
  hotel: ["Rooms", "Review", "Payment"],
  "flight-change": ["Choose flight", "Review change", "Payment"],
};
/** Payment is the last step of every flow. */
export const lastStep = (type: PayType) => STEPS[type].length - 1;

export type StateScreenProps = {
  type: PayType;
  icon: IconName;
  title: string;
  description: string;
  href: string;
  action: string;
};

/** A state that replaces the step inside the checkout shell. No mascot here (08-mascot). */
export function StateScreen({ type, icon, title, description, href, action }: StateScreenProps) {
  return (
    <TransactionShell steps={STEPS[type]} current={lastStep(type)}>
      <EmptyState compact icon={icon} headingLevel={1} title={title} description={description} actions={<ButtonLink href={href} variant="primary">{action}</ButtonLink>} />
    </TransactionShell>
  );
}

export function NotFound({ type }: { type: PayType }) {
  return <StateScreen type={type} icon="search" title="We can't find that booking" description="Check the link, or look for it in your bookings." href="/bookings" action="My bookings" />;
}
