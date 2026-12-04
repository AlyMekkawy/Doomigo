import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ApiError, fieldErrors } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { getSession } from "@/src/lib/session.server";
import { HotelDetails } from "./HotelDetails";
import { dateErrorsFrom, parseStay, MAX_PAGE_LIMIT, type DateErrors, type Hotel, type StayQuery } from "./stay";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * One GET /hotels/:id per request, shared by the title and the page (React cache). With dates, the
 * largest page of free rooms: the page groups rooms by type, so it needs them all (useStay reads any rest).
 */
const getHotel = cache((id: string, checkInDate?: string, checkOutDate?: string) =>
  serverApi<Hotel>(`/hotels/${encodeURIComponent(id)}`, { query: { checkInDate, checkOutDate, roomsLimit: checkInDate ? MAX_PAGE_LIMIT : undefined } }),
);

/** Both dates or neither: one date alone is a 400, and the page asks for the other instead. */
const stayDates = (stay: StayQuery) => (stay.checkInDate && stay.checkOutDate ? ([stay.checkInDate, stay.checkOutDate] as const) : ([] as const));

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { id } = await params;
  const dates = stayDates(parseStay(await searchParams));
  for (const attempt of [() => getHotel(id, ...dates), () => getHotel(id)]) {
    try {
      return { title: `${(await attempt()).name} | Doomigo` };
    } catch {
      // Bad dates: the page shows the hotel without them; anything else is the page's state to show.
    }
  }
  return { title: "Hotel | Doomigo" };
}

/**
 * C-05 · Hotel details (HTL-02, HTL-15, HTL-24, GEN-09). Public. The hotel, its first page of
 * reviews and, with stay dates, its first page of free rooms come from one server request; dates,
 * room pages, review pages and the chosen rooms then change on the client, which keeps the URL
 * current so reload, sharing and the sign-in return land on the same stay.
 */
export default async function HotelPage({ params, searchParams }: Props) {
  const { id } = await params;
  const stay = parseStay(await searchParams);
  const [{ hotel, dateErrors }, user] = await Promise.all([loadHotel(id, stay), getSession()]);
  const viewer = user ? { role: user.role, emailVerified: user.emailVerified } : null;
  const initialSaved = user?.role === "TRAVELER" ? await isSaved(hotel.id) : false;
  return <HotelDetails hotel={hotel} viewer={viewer} initialSaved={initialSaved} stay={stay} dateErrors={dateErrors} />;
}

/** 404 → not-found.tsx. Dates the API rejects (past, check-out first) → the hotel without rooms, errors on the date fields. */
async function loadHotel(id: string, stay: StayQuery): Promise<{ hotel: Hotel; dateErrors: DateErrors }> {
  const dates = stayDates(stay);
  try {
    return { hotel: await getHotel(id, ...dates), dateErrors: {} };
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.status === 404) notFound();
    if (err.code !== "VALIDATION_FAILED" || !dates.length) throw err;
    const errors = dateErrorsFrom(fieldErrors(err), { start: dates[0], end: dates[1] });
    try {
      return { hotel: await getHotel(id), dateErrors: errors };
    } catch (again) {
      if (again instanceof ApiError && again.status === 404) notFound();
      throw again;
    }
  }
}

/**
 * Whether this traveler has saved the hotel: one read of their saved hotels (the API has no
 * single-item check). The largest page is 100, so a traveler with more saved hotels may see "Save"
 * on one they saved; saving again is harmless (idempotent). A failed read shows "Save" too.
 */
async function isSaved(hotelId: string): Promise<boolean> {
  try {
    const { items } = await serverApi<{ items: { targetId: string }[] }>("/favourites", { query: { type: "HOTEL", limit: MAX_PAGE_LIMIT } });
    return items.some((item) => item.targetId === hotelId);
  } catch {
    return false;
  }
}
