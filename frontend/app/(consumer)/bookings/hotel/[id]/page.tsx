import type { Metadata } from "next";
import { HotelBookingDetails } from "./HotelBookingDetails";

export const metadata: Metadata = { title: "Hotel booking | Doomigo" };

export default async function HotelBookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A malformed id can't name a booking: the page shows "not found" without calling the API.
  return <HotelBookingDetails bookingId={/^[a-f0-9]{24}$/i.test(id) ? id : null} />;
}
