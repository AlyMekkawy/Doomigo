"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, Icon, type IconName } from "@/src/components/ui";
import styles from "./SavedList.module.css";

export type SavedHotel = {
  id: string;
  name: string;
  address: string;
  starRating?: number | null;
  image: { url: string } | null;
  avgRating: number;
  reviewCount: number;
};

export type SavedItinerary = {
  id: string;
  title: string;
  countryIds: string[];
  startDate: string;
  dayCount: number;
  author: { id: string; name: string };
};

/** One item of GET /api/favourites. `item` is null once the hotel or itinerary is no longer available. */
export type Favourite = { targetId: string; addedAt: string } & (
  | { targetType: "HOTEL"; item: SavedHotel | null }
  | { targetType: "ITINERARY"; item: SavedItinerary | null }
);

const KIND = {
  HOTEL: { label: "Hotel", noun: "hotel", icon: "hotel", path: "/hotels" },
  ITINERARY: { label: "Itinerary", noun: "itinerary", icon: "itinerary", path: "/itineraries" },
} as const;

/** What to call an entry in buttons and messages. */
export function favouriteName({ targetType, item }: Favourite): string {
  if (!item) return `an unavailable ${KIND[targetType].noun}`;
  return "title" in item ? item.title : item.name;
}

export type SavedCardProps = {
  favourite: Favourite;
  /** Country code → name; empty until loaded, or if loading failed. */
  countryNames: ReadonlyMap<string, string>;
  removing: boolean;
  onRemove: () => void;
};

/** A card with a button is not one big link: the title links, Remove sits on its own (09-components). */
export function SavedCard({ favourite, countryNames, removing, onRemove }: SavedCardProps) {
  const kind = KIND[favourite.targetType];
  const title = favourite.item ? (
    <Link href={`${kind.path}/${encodeURIComponent(favourite.targetId)}`} className={styles.titleLink}>
      <span className={styles.clamp}>{favouriteName(favourite)}</span>
    </Link>
  ) : (
    `This ${kind.noun} is no longer available`
  );

  return (
    <Card as="article" padding="none" className={styles.card}>
      {/* Every card gets the 16:10 media slot so the grid keeps one rhythm (09-components card anatomy). */}
      <Photo url={favourite.targetType === "HOTEL" ? favourite.item?.image?.url : undefined} icon={kind.icon} />
      <div className={styles.body}>
        <p className="dg-overline">{kind.label}</p>
        <h2 className={styles.title}>{title}</h2>
        {!favourite.item ? (
          <p className={styles.meta}>You can remove it from your saved list.</p>
        ) : favourite.targetType === "HOTEL" ? (
          <HotelDetails hotel={favourite.item} />
        ) : (
          <ItineraryDetails itinerary={favourite.item} countryNames={countryNames} />
        )}
        <div className={styles.actions}>
          <Button
            variant="ghost"
            iconStart="close"
            loading={removing}
            loadingLabel="Removing…"
            aria-label={`Remove ${favouriteName(favourite)} from saved`}
            onClick={onRemove}
          >
            Remove
          </Button>
        </div>
      </div>
    </Card>
  );
}

function Photo({ url, icon }: { url?: string; icon: IconName }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={styles.photo}>
      {url && !failed ? (
        // Served by the backend under /uploads (next.config.ts rewrite), so it is shown as is.
        <Image src={url} alt="" fill unoptimized sizes="(min-width: 640px) 400px, 100vw" onError={() => setFailed(true)} />
      ) : (
        <Icon name={icon} size={32} />
      )}
    </div>
  );
}

function HotelDetails({ hotel }: { hotel: SavedHotel }) {
  return (
    <>
      <p className={styles.meta}>{hotel.address}</p>
      {hotel.starRating ? <p className={styles.meta}>{hotel.starRating}-star hotel</p> : null}
      <p className={styles.rating}>
        {hotel.reviewCount > 0 ? (
          <>
            <Icon name="star" size={16} className={styles.star} />
            <span className="dg-tnum">
              {hotel.avgRating.toFixed(1)} out of 5 · {hotel.reviewCount} {hotel.reviewCount === 1 ? "review" : "reviews"}
            </span>
          </>
        ) : (
          "No reviews yet"
        )}
      </p>
    </>
  );
}

function ItineraryDetails({ itinerary, countryNames }: { itinerary: SavedItinerary; countryNames: ReadonlyMap<string, string> }) {
  // Never show raw codes: leave the line out until every name is known.
  const countries = itinerary.countryIds.map((code) => countryNames.get(code));
  const days = `${itinerary.dayCount} ${itinerary.dayCount === 1 ? "day" : "days"}`;
  // Same facts as a C-06 public itinerary card; no start date, which reads like the reader's own trip.
  return (
    <>
      <p className={`${styles.meta} dg-tnum`}>
        {countries.length && countries.every(Boolean) ? `${countries.join(", ")} · ${days}` : days}
      </p>
      <p className={styles.meta}>By {itinerary.author.name}</p>
    </>
  );
}
