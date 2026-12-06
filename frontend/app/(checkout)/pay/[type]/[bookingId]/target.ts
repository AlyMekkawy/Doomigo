import type { Target } from "./PayStep";

export const isObjectId = (value: string) => /^[a-f0-9]{24}$/i.test(value);

/** The route's [type] and [bookingId], or null when they can't name a booking. */
export function parseTarget({ type, bookingId }: { type: string; bookingId: string }): Target | null {
  return (type === "flight" || type === "hotel" || type === "flight-change") && isObjectId(bookingId) ? { type, bookingId } : null;
}
