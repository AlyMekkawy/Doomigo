import { BookingStatus } from '../enums/shared.enums';

// BON-01: the filters both booking modules apply for the admin analytics dashboard.
export interface BookingAnalyticsFilter {
  // Inclusive start and exclusive end of the period (UTC instants).
  periodFrom?: Date;
  periodBefore?: Date;
  status?: BookingStatus;
  providerId?: string;
}

// BON-01: one provider's (or all providers') counts and revenue, in minor units.
export interface BookingAnalyticsCounts {
  totalBookings: number;
  // Confirmed and Completed: the bookings that were paid and kept.
  paidBookings: number;
  cancelledBookings: number;
  pendingBookings: number;
  revenueMinor: number;
}

/**
 * BON-01: where a booking falls in the period. A paid booking is dated by when it was paid
 * (confirmedAt; Confirmed, Completed, and Cancelled after payment), any other one by when it was
 * made (createdAt; Pending Payment, Expired), so revenue lands in the month the money came in.
 * Written as an $or of plain field ranges so the indexes on confirmedAt and createdAt apply.
 */
export const periodMatch = (
  filter: BookingAnalyticsFilter,
): Record<string, unknown> => {
  if (!filter.periodFrom && !filter.periodBefore) return {};
  const range = {
    ...(filter.periodFrom && { $gte: filter.periodFrom }),
    ...(filter.periodBefore && { $lt: filter.periodBefore }),
  };
  return {
    $or: [{ confirmedAt: range }, { confirmedAt: null, createdAt: range }],
  };
};

/**
 * BON-01: the revenue a booking brings, as an aggregation expression: what was paid and kept,
 * the same rule as ITN-27's countedAmount (itineraries.service.ts). Confirmed / Completed → the
 * full total; Cancelled → total − refundDueMinor, never below 0, and 0 when the refund is unknown;
 * Pending Payment / Expired → 0. A status filter only narrows which bookings are counted; it
 * never changes this.
 */
// Nested $cond rather than $switch: its branches would need `then` keys (lint: no-thenable).
export const keptRevenueExpr = {
  $cond: [
    { $in: ['$status', [BookingStatus.CONFIRMED, BookingStatus.COMPLETED]] },
    '$priceSnapshot.totalMinor',
    {
      $cond: [
        {
          $and: [
            { $eq: ['$status', BookingStatus.CANCELLED] },
            { $ne: [{ $ifNull: ['$refundDueMinor', null] }, null] },
          ],
        },
        {
          $max: [
            0,
            { $subtract: ['$priceSnapshot.totalMinor', '$refundDueMinor'] },
          ],
        },
        0,
      ],
    },
  ],
};

// The per-status counters every analytics $group adds up (status read from `statusPath`).
export const countersGroup = (statusPath: string, revenuePath: string) => ({
  totalBookings: { $sum: 1 },
  paidBookings: {
    $sum: {
      $cond: [
        {
          $in: [statusPath, [BookingStatus.CONFIRMED, BookingStatus.COMPLETED]],
        },
        1,
        0,
      ],
    },
  },
  cancelledBookings: {
    $sum: { $cond: [{ $eq: [statusPath, BookingStatus.CANCELLED] }, 1, 0] },
  },
  pendingBookings: {
    $sum: {
      $cond: [{ $eq: [statusPath, BookingStatus.PENDING_PAYMENT] }, 1, 0],
    },
  },
  revenueMinor: { $sum: revenuePath },
});

export const emptyCounts = (): BookingAnalyticsCounts => ({
  totalBookings: 0,
  paidBookings: 0,
  cancelledBookings: 0,
  pendingBookings: 0,
  revenueMinor: 0,
});
