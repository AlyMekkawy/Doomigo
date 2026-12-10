"use client";

import Link from "next/link";
import { Fragment } from "react";
import { Card, Icon, Skeleton, SkeletonGroup, stretchedLink } from "@/src/components/ui";
import { cx } from "@/src/lib/cx";
import { formatDate } from "@/src/lib/format";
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
export function ItineraryCard({ itinerary, countryName, showAuthor = true, showStart = false }: { itinerary: ItineraryResult; countryName: (code: string) => string; showAuthor?: boolean; showStart?: boolean }) {
  return (
    <Card as="article" interactive padding="comfortable" className={styles.card}>
      <h2 className={styles.cardTitle}>
        <Link href={`/itineraries/${itinerary.id}`} className={stretchedLink}>{itinerary.title}</Link>
      </h2>
      {/* The countries in trip order, joined by the flight path (05-shape-depth: 2px dashed = ahead). */}
      <p className={cx("dg-overline", styles.countries)}>
        {itinerary.countryIds.map((code, i) => (
          <Fragment key={`${code}-${i}`}>
            {i > 0 ? <span className={styles.leg}><span className="dg-sr-only">, </span></span> : null}
            <span>{countryName(code)}</span>
          </Fragment>
        ))}
      </p>
      <p className={styles.cardMeta}>
        <span className={styles.days}>
          <Icon name="calendar" size={16} />
          {daysLabel(itinerary.dayCount)}
          {/* A plain date, shown as written (no time zone), so it's the same on the server and in the browser. */}
          {showStart ? <> · from <time dateTime={itinerary.startDate}>{formatDate(itinerary.startDate)}</time></> : null}
        </span>
        {showAuthor ? (
        <span className={styles.byline}>
          <span>by</span>
          {/* The ring goes on the name, not the padded 44px link, so it doesn't cover the title. */}
          <Link href={`/authors/${itinerary.author.id}`} className={styles.author}>
            <span className={styles.authorName}>{itinerary.author.name}</span>
          </Link>
        </span>
        ) : null}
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
            <Card padding="comfortable" className={styles.card}>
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
