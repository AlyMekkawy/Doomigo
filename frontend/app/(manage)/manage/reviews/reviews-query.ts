/** M-18 · GET /api/hotels/:id/reviews (HotelReviewsPage in hotel-bookings.service.ts). */
export type ReviewReply = { id: string; text: string; createdAt: string };

export type HotelReview = {
  id: string;
  rating: number;
  text: string | null;
  authorName: string;
  createdAt: string;
  editedAt: string | null;
  /** The hotel's replies, oldest first (HTL-26). */
  replies: ReviewReply[];
  isHidden: boolean;
};

export type ReviewsPage = {
  hotelId: string;
  avgRating: number;
  reviewCount: number;
  items: HotelReview[];
  page: number;
  limit: number;
  total: number;
};

/** POST /api/reviews/:id/reply (CreatedReviewReplyView). */
export type CreatedReply = { id: string; reviewId: string; hotelId: string; text: string; createdAt: string };

/** MAX_REVIEW_REPLY_LENGTH and MAX_REPLIES_PER_REVIEW in backend business.constants.ts. */
export const MAX_REPLY_LENGTH = 1000;
export const MAX_REPLIES = 50;

/** GEN-05: ten a page. */
export const PAGE_SIZE = 10;

/** "needs": only reviews without a reply (`unanswered=true`), the default view. */
export type ReviewsView = "needs" | "all";
export type ReviewsQuery = { view: ReviewsView; page: number };

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Reads the URL; anything unknown falls back to the default view and page 1. */
export function readReviewsQuery(params: Params): ReviewsQuery {
  const page = first(params.page) ?? "";
  return {
    view: first(params.view) === "all" ? "all" : "needs",
    page: /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1,
  };
}

export function reviewsHref({ view, page }: ReviewsQuery): string {
  const params = new URLSearchParams();
  if (view === "all") params.set("view", "all");
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return qs ? `/manage/reviews?${qs}` : "/manage/reviews";
}

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
