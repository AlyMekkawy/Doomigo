"use client";

import { useRef } from "react";
import { EmptyState } from "@/src/components/brand";
import { Pagination } from "@/src/components/layouts";
import { Alert, Button, Card, Checkbox, DateRangePicker, Icon, NumberStepper, Select, Skeleton, SkeletonGroup, SkeletonText } from "@/src/components/ui";
import { formatMoney } from "@/src/lib/format";
import { AGE_OPTIONS, amenityLabel, nightsLabel, PAGE_SIZE, roomTypeLabel, type Room } from "./stay";
import type { Selected, Stay } from "./useStay";
import styles from "./hotel.module.css";

export const DATES_ID = "stay-dates";
export const ROOMS_REGION_ID = "free-rooms";

/** Check-in, for "Choose dates" and "Change dates". */
export const focusCheckIn = () => document.querySelector<HTMLInputElement>(`#${DATES_ID} input`)?.focus();
export const ageSelectId = (roomId: string, index: number) => `age-${roomId}-${index}`;

export const roomName = (room: Room) => `${roomTypeLabel(room.roomType)} · Room ${room.roomNumber}`;

/**
 * C-05 · Rooms: the stay dates, the free rooms for them (HTL-15) with a checkbox each, 10 per page,
 * and "Who's staying" for every chosen room, whichever page it is on.
 */
export function Rooms({ stay }: { stay: Stay }) {
  const regionRef = useRef<HTMLDivElement>(null);
  const { view } = stay;

  function goToPage(page: number) {
    stay.setPage(page);
    regionRef.current?.focus();
  }

  let content;
  if (view.kind === "noDates") {
    content = <p className={styles.muted}>Choose your dates to see which rooms are free.</p>;
  } else if (view.kind === "loading") {
    content = view.slow ? <RoomsSkeleton /> : null;
  } else if (view.kind === "error") {
    content = (
      <Alert tone="danger" title="We couldn't load the rooms" action={<Button size="sm" onClick={stay.retry}>Try again</Button>}>
        Check your connection, then try again.
      </Alert>
    );
  } else if (view.rooms.total === 0) {
    content = (
      <EmptyState
        compact
        icon="calendar"
        headingLevel={3}
        title="No free rooms for these dates"
        description="Try other dates."
        actions={<Button onClick={focusCheckIn}>Change dates</Button>}
      />
    );
  } else {
    content = (
      <>
        <ul className={styles.roomList}>
          {view.rooms.items.map((room) => (
            <li key={room.id}>
              <RoomCard room={room} chosen={stay.selection.some((s) => s.room.id === room.id)} onToggle={() => stay.toggle(room)} />
            </li>
          ))}
        </ul>
        {view.rooms.total > PAGE_SIZE ? <Pagination page={stay.page} pageSize={PAGE_SIZE} total={view.rooms.total} onPageChange={goToPage} /> : null}
      </>
    );
  }

  return (
    <div className={styles.rooms}>
      <div id={DATES_ID} className={styles.stayDates}>
        <DateRangePicker legend="Your dates" startLabel="Check-in" endLabel="Check-out" value={stay.draft} onChange={stay.changeDates} errors={stay.dateErrors} />
      </div>
      {stay.notice ? <Alert tone="info" title={stay.notice} /> : null}
      <div id={ROOMS_REGION_ID} ref={regionRef} tabIndex={-1} aria-label="Free rooms" aria-busy={view.kind === "loading"} className={styles.region}>
        {content}
      </div>
      {stay.selection.length ? <WhoIsStaying stay={stay} /> : null}
    </div>
  );
}

/** A free room: one checkbox (the card holds no link), its beds, size and price for the whole stay. */
function RoomCard({ room, chosen, onToggle }: { room: Room; chosen: boolean; onToggle: () => void }) {
  const beds = room.bedConfiguration ?? (room.bedCount ? `${room.bedCount} ${room.bedCount === 1 ? "bed" : "beds"}` : null);
  const facts = [beds, `Up to ${room.maxOccupancy} ${room.maxOccupancy === 1 ? "guest" : "guests"}`, ...room.amenities.map(amenityLabel)].filter(Boolean).join(" · ");
  return (
    <Card padding="standard" selected={chosen} className={styles.room}>
      <Checkbox checked={chosen} onChange={onToggle} label={<span className={styles.roomName}>{roomName(room)}</span>} description={facts} />
      <p className={styles.roomPrice}>
        <strong>{formatMoney(room.totalMinor, room.currency)}</strong>
        <span> for {nightsLabel(room.nightCount)}</span>
        <span className={styles.perNight}>{formatMoney(room.pricePerNightMinor, room.currency)} / night</span>
      </p>
    </Card>
  );
}

/** Guests per chosen room: pre-filled from the search's guests, adults 1 to the room's maximum, an age per child. */
function WhoIsStaying({ stay }: { stay: Stay }) {
  return (
    <div className={styles.staying}>
      <h3 className={styles.subTitle}>Who&apos;s staying</h3>
      <p className={styles.muted}>
        We spread the {stay.guests} {stay.guests === 1 ? "guest" : "guests"} from your search across your rooms. Change them for each room.
      </p>
      {stay.selection.map((selected) => (
        <GuestSplit key={selected.room.id} selected={selected} stay={stay} />
      ))}
    </div>
  );
}

function GuestSplit({ selected, stay }: { selected: Selected; stay: Stay }) {
  const { room, adults, childAges } = selected;
  const children = childAges.length;
  const error = stay.roomErrors[room.id];

  const setChildren = (count: number) =>
    stay.updateGuests(room.id, adults, count > children ? [...childAges, ...Array<null>(count - children).fill(null)] : childAges.slice(0, count));
  const setAge = (index: number, value: string) =>
    stay.updateGuests(room.id, adults, childAges.map((age, i) => (i === index ? (value === "" ? null : Number(value)) : age)));

  return (
    <fieldset className={styles.split}>
      <legend className={styles.splitLegend}>{roomName(room)}</legend>
      <div className={styles.steppers}>
        <NumberStepper label="Adults" value={adults} min={1} max={room.maxOccupancy - children} onChange={(n) => stay.updateGuests(room.id, n, childAges)} />
        <NumberStepper label="Children" help="Ages 0 to 17" value={children} min={0} max={room.maxOccupancy - adults} onChange={setChildren} />
      </div>
      <p className={styles.muted}>Up to {room.maxOccupancy} {room.maxOccupancy === 1 ? "guest" : "guests"} in this room.</p>
      {children ? (
        <div className={styles.ages}>
          {childAges.map((age, i) => (
            <Select
              key={i}
              id={ageSelectId(room.id, i)}
              label={`Child ${i + 1} age`}
              placeholder="Choose age"
              options={AGE_OPTIONS}
              value={age === null ? "" : String(age)}
              error={stay.checkAges && age === null ? "Choose this child's age" : undefined}
              onChange={(e) => setAge(i, e.target.value)}
            />
          ))}
        </div>
      ) : null}
      {error ? (
        <p className={styles.fieldError} role="alert">
          <Icon name="error" size={16} />
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

function RoomsSkeleton() {
  return (
    <SkeletonGroup label="Loading rooms">
      <ul className={styles.roomList}>
        {[0, 1, 2].map((i) => (
          <li key={i}>
            <Card padding="standard" className={styles.room}>
              <Skeleton width="50%" height={20} />
              <SkeletonText lines={2} />
            </Card>
          </li>
        ))}
      </ul>
    </SkeletonGroup>
  );
}
