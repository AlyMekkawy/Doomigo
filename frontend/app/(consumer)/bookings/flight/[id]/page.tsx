import type { Metadata } from "next";
import { FlightBookingDetails } from "./FlightBookingDetails";

export const metadata: Metadata = { title: "Flight booking | Doomigo" };

export default async function FlightBookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A malformed id can't name a booking: the page shows "not found" without calling the API.
  return <FlightBookingDetails bookingId={/^[a-f0-9]{24}$/i.test(id) ? id : null} />;
}
