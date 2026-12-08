import type { Metadata } from "next";
import { NoAccess } from "@/src/components/layouts";
import { requireRole } from "@/src/lib/session.server";
import { HotelReviews } from "./HotelReviews";
import { readReviewsQuery, reviewsHref } from "./reviews-query";

export const metadata: Metadata = { title: "Reviews | Doomigo" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** M-18 · The hotel's reviews and the moderator's replies (HTL-24, HTL-26). Hotel moderators only; the layout already keeps guests and travelers out. */
export default async function ReviewsPage({ searchParams }: { searchParams: SearchParams }) {
  const query = readReviewsQuery(await searchParams);
  const user = await requireRole(["HOTEL_MODERATOR"], reviewsHref(query));
  if (!user?.provider) {
    return <NoAccess description="Only hotel moderators can answer reviews, for the hotel they manage." homeHref="/manage" />;
  }
  return <HotelReviews hotelId={user.provider.id} query={query} />;
}
