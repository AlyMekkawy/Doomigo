import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { FlightBookingDetails, type FlightBookingInitial } from "./FlightBookingDetails";
import type { FlightBooking, SeatsView } from "./booking";

export const metadata: Metadata = { title: "Flight booking | Doomigo" };

/** C-13 · Dynamic SSR (docs/RENDERING.md): private to its traveler, so the booking loads here per request. */
export default async function FlightBookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A malformed id can't name a booking: the page shows "not found" without calling the API.
  const bookingId = /^[a-f0-9]{24}$/i.test(id) ? id : null;
  return <FlightBookingDetails bookingId={bookingId} initial={bookingId ? await load(bookingId) : null} />;
}

async function load(id: string): Promise<FlightBookingInitial> {
  let booking: FlightBooking;
  try {
    booking = await serverApi<FlightBooking>(`/flight-bookings/${id}`);
  } catch (err) {
    const e = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
    // Signed out (e.g. a link from an email): sign in and come back.
    if (e.status === 401) redirect(`/sign-in?next=${encodeURIComponent(`/bookings/flight/${id}`)}`);
    return { error: { status: e.status, code: e.code, message: e.message } };
  }
  // Seats are the traveler's own to read (the endpoint refuses admins); without them the page leaves the seat out.
  const seated = booking.status === "CONFIRMED" || booking.status === "COMPLETED";
  const seats = seated ? await serverApi<SeatsView>(`/flight-bookings/${id}/seats`).catch(() => null) : null;
  return { booking, seats };
}
