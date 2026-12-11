import { CabinClass } from '../common/enums/shared.enums';

export const DEFAULT_BOOKING_CURRENCY = 'EGP'; // TODO(VERIFY-1)

// Read lazily: schema files load before ConfigModule has applied .env.
export const getBookingCurrency = (): string =>
  process.env.BOOKING_CURRENCY ?? DEFAULT_BOOKING_CURRENCY;

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // TODO(VERIFY-2)
export const MAX_IMAGES_PER_ENTITY = 5; // TODO(VERIFY-2)
export const MAX_AVAILABILITY_RANGE_DAYS = 366;
export const MAX_PASSENGERS_PER_BOOKING = 9; // TODO(VERIFY-9)
// FLT-04: upper bounds of a cabin category, so out-of-range values are a 400, never a 500.
export const MAX_CABIN_SEATS = 1000;
export const MAX_FREE_BAGS = 10;
export const MAX_BAG_WEIGHT_KG = 100;
export const MAX_ITINERARY_DAYS = 60; // ITN-05 (VERIFY-11 resolved)
export const MAX_ACTIVITIES_PER_DAY = 30;
export const MAX_TAGS_PER_POST = 5;
export const STATUS_HISTORY_MAX = 20;

export const ADULT_MIN_AGE = 12; // TODO(VERIFY-20)
export const CHILD_MIN_AGE = 2; // TODO(VERIFY-20)

export const MAX_USER_NAME_LENGTH = 100;
export const MAX_REPORT_EXCERPT_LENGTH = 500;
export const MAX_REPORT_DETAILS_LENGTH = 1000;
export const MAX_NOTIFICATION_TITLE_LENGTH = 150;
export const MAX_NOTIFICATION_MESSAGE_LENGTH = 1000;
// HTL-23: "one rating (1-5) and an optional review (max 1000 characters)".
export const MIN_REVIEW_RATING = 1;
export const MAX_REVIEW_RATING = 5;
export const MAX_REVIEW_TEXT_LENGTH = 1000;
// HTL-26: a hotel moderator's reply to a review, bounded like the review itself. A review keeps
// its replies inside its own document, so the thread is capped (an input bound, not a rule of
// the requirement).
export const MAX_REVIEW_REPLY_LENGTH = 1000;
export const MAX_REPLIES_PER_REVIEW = 50;
export const MAX_ITINERARY_TITLE_LENGTH = 100; // ITN-01
export const MAX_ITINERARY_DESCRIPTION_LENGTH = 5000;
// ITN-10: activity text is bounded like the rest of the itinerary, so 60 days of 30
// activities stay well under MongoDB's 16 MB document limit.
export const MAX_ACTIVITY_TITLE_LENGTH = 100;
export const MAX_ACTIVITY_DESCRIPTION_LENGTH = 2000;
// ITN-10: one money amount in minor units. Summing every amount in a full itinerary stays
// far below Number.MAX_SAFE_INTEGER, so budget subtotals stay exact.
export const MAX_AMOUNT_MINOR = 1_000_000_000_000;
// ITN-16: free-text description of a transport cost (e.g. "Morning train").
export const MAX_TRANSPORT_COST_DESCRIPTION_LENGTH = 500;
// ITN-16: transport costs per itinerary, so the document stays bounded.
export const MAX_TRANSPORT_COSTS = 100;
// ITN-14: budget entries per day, and the length of an entry's description; bounded like
// activities and transport costs so a full itinerary stays far below 16 MB.
export const MAX_BUDGET_ENTRIES_PER_DAY = 30;
export const MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH = 500;
// ITN-27: bookings linked to one itinerary.
export const MAX_LINKED_BOOKINGS = 30;
// ITN-05: free-text notes per day; bounded so 60 days stay far below MongoDB's 16 MB limit.
export const MAX_ITINERARY_DAY_NOTES_LENGTH = 2000;
// ITN-01: an itinerary may span several countries, not an unbounded list.
export const MAX_ITINERARY_COUNTRIES = 20;
export const MAX_BLOG_TITLE_LENGTH = 200;
export const MAX_BLOG_BODY_LENGTH = 50_000;
export const MAX_TAG_LENGTH = 30;
// BLG-09: the body excerpt on post list items, in characters (whitespace collapsed).
export const BLOG_EXCERPT_LENGTH = 200;
// BLG-09: the longest search keyword (as ITN-21).
export const MAX_POST_SEARCH_LENGTH = 100;
export const MAX_COMMENT_BODY_LENGTH = 500;

// Min 8 characters with at least one letter and one digit (ACC-01).
export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;

// bcryptjs cost used by the seed script and the auth module.
export const PASSWORD_HASH_ROUNDS = 10;
// bcrypt ignores everything after the first 72 bytes, so longer passwords are rejected rather
// than silently shortened.
export const MAX_PASSWORD_BYTES = 72;

// ACC-06: consecutive failed logins before the account is locked, and the lock duration.
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;

// Sessions: a short-lived access JWT plus a rotating refresh token stored (hashed) in auth_sessions.
// A session expires after SESSION_IDLE_MINUTES without an authenticated request (VERIFY-7 resolved).
export const ACCESS_TOKEN_TTL_MINUTES = 15;
export const SESSION_IDLE_MINUTES = 30;
export const ACCESS_COOKIE_NAME = 'access_token';
export const REFRESH_COOKIE_NAME = 'refresh_token';

// ACC-07a: admin password reset. The temporary password is single-purpose: logging in
// with it yields only a short-lived change token for POST /api/auth/reset-password.
export const TEMP_PASSWORD_LENGTH = 16;
export const PASSWORD_CHANGE_TOKEN_TTL_MINUTES = 10;
export const PASSWORD_CHANGE_COOKIE_NAME = 'password_change_token';

// Pagination for every list endpoint (SCHEMA.md §10.4). GEN-05: page size 10.
export const DEFAULT_PAGE_LIMIT = 10;
export const MAX_PAGE_LIMIT = 100;

// ACC-17: deepest reachable row (page × limit) of the admin booking list.
export const MAX_ADMIN_BOOKINGS_WINDOW = 10_000;

// ACC-14: longest accepted search term for the admin account list.
export const MAX_ACCOUNT_SEARCH_LENGTH = 100;

// SCHEMA.md §10.1: transient transaction errors (e.g. WriteConflict when several users
// comment on or like the same post at once) are retried with jittered exponential
// backoff until this deadline, instead of a fixed retry count.
export const TRANSACTION_RETRY_DEADLINE_MS = 2000;
export const TRANSACTION_RETRY_BASE_DELAY_MS = 20;
export const TRANSACTION_RETRY_MAX_DELAY_MS = 200;

// ACC-02: a verification link stays valid this long, and a new one can be requested
// only after the cooldown, so the resend endpoint cannot be used to flood an inbox.
export const EMAIL_VERIFICATION_TTL_HOURS = 24; // TODO(VERIFY-24)
export const EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS = 60; // TODO(VERIFY-24)

// ACC-07: a forgotten-password reset link works once, for this long, and only until a newer
// link is requested. The link opens the frontend page <APP_URL>/reset-password?token=...
export const PASSWORD_RESET_TOKEN_TTL_MINUTES = 30;
export const PASSWORD_RESET_TOKEN_BYTES = 32;
export const PASSWORD_RESET_PATH = '/reset-password';

// FLT-22: a flight hold keeps its seats this long. The requirement's 10 minutes wins over the
// earlier 15 in SCHEMA.md (VERIFY-5); always use this constant, never the number.
export const FLIGHT_HOLD_MINUTES = 10;
// HTL-18: a hotel hold keeps its rooms this long. The requirement's 10 minutes wins over the
// earlier 15 in SCHEMA.md (VERIFY-5); always use this constant, never the number.
export const HOTEL_HOLD_MINUTES = 10;
// HTL-11 / HTL-16: input bounds (not set by a requirement), so oversized requests are a 400.
export const MAX_ROOMS_PER_RESERVATION = 9;
export const MAX_GUESTS_PER_SEARCH = 36;
// HTL-16: children are aged 0-17.
export const MAX_CHILD_AGE = 17;
// FLT-22 / HTL-18: how often expired holds are released (every minute; SCHEMA.md §0.5).
export const HOLD_SWEEP_CRON = '* * * * *';
// GEN-11: how often Confirmed bookings whose trip or stay has ended become Completed (every 15
// minutes; SCHEMA.md §0.5).
export const COMPLETION_SWEEP_CRON = '*/15 * * * *';
// ITN-18: exchange rates are "fetched once per day" (00:05 UTC), all relative to one base.
export const FX_FETCH_CRON = '5 0 * * *';
export const FX_BASE_CURRENCY = 'USD';
// ITN-18: rates older than this are fetched again on the next request (a daily run was missed,
// e.g. the server was down), at most once per FX_RETRY_MINUTES while the API keeps failing.
export const FX_REFRESH_AFTER_HOURS = 24;
export const FX_RETRY_MINUTES = 60;
// ITN-18: rates older than this are still used ("the last cached rates are used") but flagged
// stale, so the page can say they are not today's.
export const FX_STALE_AFTER_HOURS = 36;
// GEN-11: the check-out time (in UTC) used for a reservation with no policy snapshot.
export const DEFAULT_CHECK_OUT_TIME = '12:00';
// SCHEMA.md §0.5 (VERIFY-10): lap infants, at most one per adult, do not take a seat.
export const INFANTS_OCCUPY_SEAT = false;
// FLT-28 (SCHEMA.md §5.8): the seat letters of every row, per cabin class. A cabin's seat map is
// generated from these and its capacity (rows start at 1 in each cabin). Fixed before go-live:
// changing them re-labels seats already chosen.
export const CABIN_SEAT_LETTERS: Readonly<Record<CabinClass, string>> = {
  [CabinClass.FIRST]: 'ABCD',
  [CabinClass.BUSINESS]: 'ABCD',
  [CabinClass.PREMIUM_ECONOMY]: 'ABCDEF',
  [CabinClass.ECONOMY]: 'ABCDEF',
};
