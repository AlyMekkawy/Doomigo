import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { HotelBookingDetails, type HotelBookingInitial } from "./HotelBookingDetails";
import type { HotelBooking } from "./booking";

export const metadata: Metadata = { title: "Hotel booking | Doomigo" };

/** C-13 · Dynamic SSR (docs/RENDERING.md): private to its traveler, so the booking loads here per request. */
export default async function HotelBookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A malformed id can't name a booking: the page shows "not found" without calling the API.
  const bookingId = /^[a-f0-9]{24}$/i.test(id) ? id : null;
  return <HotelBookingDetails bookingId={bookingId} initial={bookingId ? await load(bookingId) : null} />;
}

async function load(id: string): Promise<HotelBookingInitial> {
  let booking: HotelBooking;
  try {
    booking = await serverApi<HotelBooking>(`/hotel-bookings/${id}`);
  } catch (err) {
    const e = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong.");
    // Signed out (e.g. a link from an email): sign in and come back.
    if (e.status === 401) redirect(`/sign-in?next=${encodeURIComponent(`/bookings/hotel/${id}`)}`);
    return { error: { status: e.status, code: e.code, message: e.message } };
  }
  return { booking };
}
