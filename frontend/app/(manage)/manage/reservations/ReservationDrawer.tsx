"use client";

import { Button, Dialog, StatusBadge } from "@/src/components/ui";
import { formatDate, formatTime } from "@/src/lib/format";
import { plural, type ReservationRow } from "./reservations-query";
import styles from "./Reservations.module.css";

// In the hotel's zone like the stay dates; the viewer's (and said so) until the hotel loads.
function when(instant: string, hotelZone?: string): string {
  const zone = hotelZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `${formatDate(instant, zone)} at ${formatTime(instant, zone)}, ${hotelZone ? "hotel time" : "your time"}`;
}

export const guestName = (row: ReservationRow) => row.guest.name ?? "Deleted guest";

function roomGuests(adults: number, childAges: number[]): string {
  const parts = [plural(adults, "adult", "adults")];
  if (childAges.length) parts.push(`${plural(childAges.length, "child", "children")} (${childAges.length === 1 ? "age" : "ages"} ${childAges.join(", ")})`);
  return parts.join(", ");
}

export type ReservationDrawerProps = {
  /** The reservation to show; kept while the drawer closes so its text doesn't blank out. */
  row: ReservationRow | null;
  open: boolean;
  /** The hotel's time zone, once loaded. */
  timeZone?: string;
  onClose: () => void;
};

/** A7 row details, read only: the API gives moderators no actions on a reservation (HTL-22). */
export function ReservationDrawer({ row, open, timeZone, onClose }: ReservationDrawerProps) {
  return (
    <Dialog
      open={open && Boolean(row)}
      onClose={onClose}
      placement="right"
      title={row ? guestName(row) : "Reservation"}
      description={row?.bookingReference ? <>Reference <span className="dg-mono">{row.bookingReference}</span></> : undefined}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {row ? (
        <dl className={styles.details}>
          <div>
            <dt>Status</dt>
            <dd><StatusBadge kind="booking" status={row.status} /></dd>
          </div>
          <div>
            <dt>Check-in</dt>
            <dd>{formatDate(row.checkInDate)}</dd>
          </div>
          <div>
            <dt>Check-out</dt>
            <dd>{formatDate(row.checkOutDate)}</dd>
          </div>
          <div>
            <dt>Length of stay</dt>
            <dd>{plural(row.nightCount, "night", "nights")}</dd>
          </div>
          <div>
            <dt>Guests</dt>
            <dd>{row.guestCount}</dd>
          </div>
          <div>
            <dt>{row.rooms.length === 1 ? "Room" : `Rooms (${row.rooms.length})`}</dt>
            <dd>
              <ul className={styles.rooms}>
                {row.rooms.map((room, i) => (
                  <li key={`${room.roomId}-${i}`}>
                    <span className={styles.roomName}>Room {room.roomNumber} · {room.roomType}</span>
                    <span className={styles.cellMeta}>{roomGuests(room.adults, room.childAges)}</span>
                  </li>
                ))}
              </ul>
            </dd>
          </div>
          <div>
            <dt>Booked</dt>
            <dd>{when(row.createdAt, timeZone)}</dd>
          </div>
          {row.confirmedAt ? (
            <div>
              <dt>Confirmed</dt>
              <dd>{when(row.confirmedAt, timeZone)}</dd>
            </div>
          ) : null}
          {row.cancelledAt ? (
            <div>
              <dt>Cancelled</dt>
              <dd>{when(row.cancelledAt, timeZone)}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </Dialog>
  );
}
