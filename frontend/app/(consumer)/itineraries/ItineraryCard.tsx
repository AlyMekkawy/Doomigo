"use client";

import Link from "next/link";
import { Card, Icon, Skeleton, SkeletonGroup, stretchedLink } from "@/src/components/ui";
import { cx } from "@/src/lib/cx";
import { daysLabel } from "./itinerary-query";
import styles from "./itineraries.module.css";

/** One item of GET /api/itineraries/public/search. */
export type ItineraryResult = {
  id: string;
  title: string;
  countryIds: string[];
  startDate: string;
  dayCount: number;
  publishedAt: string | null;
  author: { id: string; name: string };
};

/**
 * C-06 · A result. The title is the card's link to the itinerary (C-07), stretched over the whole card.
 * The author's name is a second link (C-10), raised above it with its own focus ring.
 * The heading comes first in the source, so a screen reader meets the title first. The countries
 * still show above it, as the card's overline.
 */
export function ItineraryCard({ itinerary, countryName }: { itinerary: ItineraryResult; countryName: (code: string) => string }) {
  return (
    <Card as="article" interactive padding="standard" className={styles.card}>
      <h2 className={styles.cardTitle}>
        <Link href={`/itineraries/${itinerary.id}`} className={stretchedLink}>{itinerary.title}</Link>
      </h2>
      <p className={cx("dg-overline", styles.countries)}>{itinerary.countryIds.map(countryName).join(" · ")}</p>
      <p className={styles.cardMeta}>
        <span className={styles.days}>
          <Icon name="calendar" size={16} />
          {daysLabel(itinerary.dayCount)}
        </span>
        <span className={styles.byline}>
          <span>by</span>
          <Link href={`/authors/${itinerary.author.id}`} className={styles.author}>{itinerary.author.name}</Link>
        </span>
      </p>
    </Card>
  );
}

/** Loading (300ms–2s): cards shaped like the real ones, announced once. */
export function ResultsSkeleton() {
  return (
    <SkeletonGroup label="Loading itineraries">
      <ul className={styles.results}>
        {[0, 1, 2, 3].map((i) => (
          <li key={i}>
            <Card padding="standard" className={styles.card}>
              <Skeleton width="85%" height={22} />
              <Skeleton width="45%" height={12} className={styles.countries} />
              <Skeleton width="60%" height={14} />
            </Card>
          </li>
        ))}
      </ul>
    </SkeletonGroup>
  );
}
