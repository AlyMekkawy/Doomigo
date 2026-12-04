"use client";

import { useRef, useState } from "react";
import { EmptyState } from "@/src/components/brand";
import { Pagination } from "@/src/components/layouts";
import { Alert, Button, Card, DateRangePicker, Icon, NumberStepper, Select, Skeleton, SkeletonGroup, SkeletonText } from "@/src/components/ui";
import { formatMoney } from "@/src/lib/format";
import { AGE_OPTIONS, amenityLabel, groupRooms, MAX_GUESTS, MAX_ROOMS, nightsLabel, PAGE_SIZE, roomTypeLabel, type Room } from "./stay";
import type { Selected, Stay } from "./useStay";
import styles from "./hotel.module.css";

export const DATES_ID = "stay-dates";
export const ROOMS_REGION_ID = "free-rooms";

/** Check-in, for "Choose dates" and "Change dates". */
export const focusCheckIn = () => document.querySelector<HTMLInputElement>(`#${DATES_ID} input`)?.focus();
export const ageSelectId = (roomId: string, index: number) => `age-${roomId}-${index}`;

export const roomName = (room: Room) => `${roomTypeLabel(room.roomType)} · Room ${room.roomNumber}`;

/**
 * C-05 · Rooms: the stay dates and party size, then the free rooms for them (HTL-15) as one card per
 * room type with a count, 10 types per page. Each chosen room's guests are set inside its type's card.
 */
export function Rooms({ stay }: { stay: Stay }) {
  const regionRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  const { view } = stay;

  function goToPage(next: number) {
    setPage(next);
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
  } else if (view.rooms.length === 0) {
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
    const groups = groupRooms(view.rooms);
    const last = Math.max(1, Math.ceil(groups.length / PAGE_SIZE));
    const shown = Math.min(page, last); // fewer types after new dates: the last page there is
    content = (
      <>
        <ul className={styles.roomList}>
          {groups.slice((shown - 1) * PAGE_SIZE, shown * PAGE_SIZE).map((group) => (
            <li key={group[0].id}>
              <RoomTypeCard group={group} stay={stay} />
            </li>
          ))}
        </ul>
        {groups.length > PAGE_SIZE ? <Pagination page={shown} pageSize={PAGE_SIZE} total={groups.length} onPageChange={goToPage} /> : null}
      </>
    );
  }

  const short = stay.selection.length > 0 && stay.placedGuests < stay.guests;
  return (
    <div className={styles.rooms}>
      <div className={styles.stayControls}>
        <div id={DATES_ID} className={styles.stayDates}>
          <DateRangePicker legend="Your dates" startLabel="Check-in" endLabel="Check-out" value={stay.draft} onChange={stay.changeDates} errors={stay.dateErrors} />
        </div>
        <NumberStepper label="Guests" help="Your whole party" value={stay.guests} min={1} max={MAX_GUESTS} onChange={stay.changeGuests} className={styles.party} />
      </div>
      {stay.notice ? <Alert tone="info" title={stay.notice} /> : null}
      <div id={ROOMS_REGION_ID} ref={regionRef} tabIndex={-1} aria-label="Free rooms" aria-busy={view.kind === "loading"} className={styles.region}>
        {content}
      </div>
      {short ? (
        <p className={styles.muted} role="status">
          Your rooms hold {stay.placedGuests} of your {stay.guests} guests. Add a room or more guests to a room.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Identical free rooms as one card: beds, size, price for the whole stay, how many are free, and a
 * count to choose. The chosen rooms' guests are set right under it.
 */
function RoomTypeCard({ group, stay }: { group: Room[]; stay: Stay }) {
  const room = group[0];
  const chosen = stay.selection.filter((s) => group.some((r) => r.id === s.room.id));
  const roomsLeft = MAX_ROOMS - stay.selection.length;
  const beds = room.bedConfiguration ?? (room.bedCount ? `${room.bedCount} ${room.bedCount === 1 ? "bed" : "beds"}` : null);
  const facts = [beds, `Up to ${room.maxOccupancy} ${room.maxOccupancy === 1 ? "guest" : "guests"}`, ...room.amenities.map(amenityLabel)].filter(Boolean).join(" · ");
  return (
    <Card padding="standard" selected={chosen.length > 0} className={styles.room}>
      <div className={styles.roomHead}>
        <div>
          <h3 className={styles.roomName}>{roomTypeLabel(room.roomType)}</h3>
          <p className={styles.muted}>{facts}</p>
        </div>
        <p className={styles.roomPrice}>
          <strong>{formatMoney(room.totalMinor, room.currency)}</strong>
          <span> for {nightsLabel(room.nightCount)}</span>
          <span className={styles.perNight}>{formatMoney(room.pricePerNightMinor, room.currency)} / night per room</span>
        </p>
      </div>
      <NumberStepper
        label="Rooms"
        help={roomsLeft <= 0 && chosen.length < group.length ? `Up to ${MAX_ROOMS} rooms per reservation` : `${group.length} free`}
        value={chosen.length}
        min={0}
        max={Math.min(group.length, chosen.length + roomsLeft)}
        onChange={(count) => stay.setGroupCount(group, count)}
      />
      {chosen.map((selected) => (
        <GuestSplit key={selected.room.id} selected={selected} stay={stay} />
      ))}
    </Card>
  );
}

function GuestSplit({ selected, stay }: { selected: Selected; stay: Stay }) {
  const { room, adults, childAges } = selected;
  const children = childAges.length;
  const error = stay.roomErrors[room.id];
  // HTL-16: one adult per reservation, and no room empty. A room can go child-only while another has an adult.
  const adultElsewhere = stay.selection.some((s) => s.room.id !== room.id && s.adults > 0);
  const minAdults = adultElsewhere && children > 0 ? 0 : 1;

  const setChildren = (count: number) =>
    stay.updateGuests(room.id, adults, count > children ? [...childAges, ...Array<null>(count - children).fill(null)] : childAges.slice(0, count));
  const setAge = (index: number, value: string) =>
    stay.updateGuests(room.id, adults, childAges.map((age, i) => (i === index ? (value === "" ? null : Number(value)) : age)));

  return (
    <fieldset className={styles.split}>
      <legend className={styles.splitLegend}>Room {room.roomNumber}</legend>
      <div className={styles.steppers}>
        <NumberStepper label="Adults" value={adults} min={minAdults} max={room.maxOccupancy - children} onChange={(n) => stay.updateGuests(room.id, n, childAges)} />
        <NumberStepper label="Children" help="Ages 0 to 17" value={children} min={adults > 0 ? 0 : 1} max={room.maxOccupancy - adults} onChange={setChildren} />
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
