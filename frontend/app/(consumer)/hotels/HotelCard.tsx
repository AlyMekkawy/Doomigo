"use client";

import Link from "next/link";
import { useState } from "react";
import { Card, Icon, stretchedLink } from "@/src/components/ui";
import { formatMoney } from "@/src/lib/format";
import styles from "./hotels.module.css";

/** One item of GET /api/hotels/search. */
export type HotelResult = {
  id: string;
  name: string;
  address: string;
  cityId: string;
  countryCode: string | null;
  starRating?: number;
  amenities: string[];
  image: { url: string } | null;
  avgRating: number;
  reviewCount: number;
  freeRoomCount: number;
  pricePerNightMinor: number;
  currency: string;
};

/**
 * C-04 · A result: one link (the name, stretched over the card) to the hotel with the same dates and
 * guests. The price is the API's per-night price (the results head states the stay); no stay total is
 * shown, because nightly prices can differ (the hotel page shows each room's total).
 */
export function HotelCard({ hotel, href, rooms }: { hotel: HotelResult; href: string; rooms: number }) {
  // A missing or broken photo (e.g. /uploads isn't served on this origin yet) shows a neutral placeholder.
  const [broken, setBroken] = useState(false);
  const photo = hotel.image && !broken ? hotel.image.url : null;

  return (
    <Card as="article" interactive padding="none" className={styles.card}>
      <div className={styles.media}>
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- a backend /uploads file; next.config.ts has no image setup for it yet
          <img src={photo} alt="" className={styles.photo} loading="lazy" onError={() => setBroken(true)} />
        ) : (
          <span className={styles.placeholder} aria-hidden="true">
            <Icon name="hotel" size={32} />
          </span>
        )}
      </div>
      <div className={styles.cardBody}>
        <h2 className={styles.cardTitle}>
          <Link href={href} className={stretchedLink}>{hotel.name}</Link>
        </h2>
        <p className={styles.address}>{hotel.address}</p>
        <ul className={styles.facts}>
          {hotel.starRating ? <li>{hotel.starRating}-star hotel</li> : null}
          <li>
            <Icon name="star" size={16} className={styles.star} />
            {hotel.reviewCount > 0 ? (
              <span>
                <span className="dg-sr-only">Guest rating </span>
                {hotel.avgRating.toFixed(1)}
                <span className="dg-sr-only"> out of 5</span>
                {` · ${hotel.reviewCount} ${hotel.reviewCount === 1 ? "review" : "reviews"}`}
              </span>
            ) : (
              <span>No reviews yet</span>
            )}
          </li>
        </ul>
        {/* The API's price is the cheapest free room's (HTL-12): with several rooms, say it is per room. */}
        <p className={styles.price}>
          {rooms > 1 ? "from " : null}
          <strong className="dg-tnum">{formatMoney(hotel.pricePerNightMinor, hotel.currency)}</strong>
          {rooms > 1 ? " per room, per night" : " / night"}
        </p>
      </div>
    </Card>
  );
}
