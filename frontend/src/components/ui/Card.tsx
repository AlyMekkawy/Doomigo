import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "@/src/lib/cx";
import styles from "./Card.module.css";

export type CardProps = HTMLAttributes<HTMLElement> & {
  as?: "div" | "article" | "section" | "li";
  /** Hover lift. Use when the whole card is ONE link (put the <a> inside, stretched via `stretchedLink`). */
  interactive?: boolean;
  /** 2px midnight border for the chosen option. */
  selected?: boolean;
  /** none · compact 16 (admin) · standard 24 (app) · comfortable 32 (public). */
  padding?: "none" | "compact" | "standard" | "comfortable";
};

/** Raised surface: hairline border + base shadow. Never put grain or a coloured left border on it. */
export function Card({ as: Tag = "div", interactive, selected, padding = "standard", className, children, ...rest }: CardProps) {
  return (
    <Tag className={cx(styles.card, styles[padding], interactive && styles.interactive, selected && styles.selected, className)} {...rest}>
      {children}
    </Tag>
  );
}

/** Class to put on the card's single link so the whole card is clickable without nesting interactive elements. */
export const stretchedLink = styles.stretchedLink;

export type TicketCardProps = {
  /** The trip side: route, dates, names. */
  children: ReactNode;
  /** The stub: reference, seat, gate. */
  stub: ReactNode;
  className?: string;
};

/** Ticket stub — ONLY for confirmed bookings, e-tickets and reservation summaries. */
export function TicketCard({ children, stub, className }: TicketCardProps) {
  return (
    <article className={cx(styles.ticket, className)}>
      <div className={styles.ticketMain}>{children}</div>
      <div className={styles.ticketStub}>{stub}</div>
    </article>
  );
}
