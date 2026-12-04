"use client";

import { useRef, useState } from "react";
import { DetailLayout, DetailSection, PageHeader } from "@/src/components/layouts";
import { Button, ButtonLink, Icon, useToast } from "@/src/components/ui";
import { api } from "@/src/lib/api";
import { cx } from "@/src/lib/cx";
import { formatMoney } from "@/src/lib/format";
import { BookingCard, MobileBar, useReserve } from "./Booking";
import { Reviews } from "./Reviews";
import { Rooms } from "./Rooms";
import { amenityLabel, policyLines, signInHref, type DateErrors, type Hotel, type HotelImage, type StayQuery, type Viewer } from "./stay";
import { useStay } from "./useStay";
import styles from "./hotel.module.css";

export type HotelDetailsProps = {
  hotel: Hotel;
  viewer: Viewer;
  /** Whether this traveler has saved the hotel (read once by the server page). */
  initialSaved: boolean;
  stay: StayQuery;
  dateErrors: DateErrors;
};

const ANCHORS = [
  { id: "overview", label: "Overview" },
  { id: "rooms", label: "Rooms" },
  { id: "policies", label: "Policies" },
  { id: "reviews", label: "Reviews" },
];

/**
 * C-05 · Hotel details (A5): decision information first, the rooms with a sticky stay card (a bar
 * on phones) holding the one primary action, then policies and reviews. No Wingo on A5.
 */
export function HotelDetails({ hotel, viewer, initialSaved, stay: initialStay, dateErrors }: HotelDetailsProps) {
  const stay = useStay(hotel, initialStay, dateErrors);
  const reserve = useReserve(hotel, stay);

  return (
    <div className={styles.page}>
      <DetailLayout
        header={
          <PageHeader
            title={hotel.name}
            breadcrumbs={[{ label: "Hotels", href: "/hotels" }, { label: hotel.name }]}
            meta={<HotelMeta hotel={hotel} />}
            actions={<SaveButton hotelId={hotel.id} viewer={viewer} initialSaved={initialSaved} signInNext={stay.href} />}
          />
        }
        media={<Gallery name={hotel.name} images={hotel.images} />}
        anchors={ANCHORS}
        aside={<BookingCard stay={stay} viewer={viewer} reserve={reserve} />}
        mobileBar={<MobileBar stay={stay} viewer={viewer} reserve={reserve} />}
      >
        <DetailSection id="overview" title="Overview">
          <Overview hotel={hotel} />
        </DetailSection>
        <DetailSection id="rooms" title="Rooms">
          <Rooms stay={stay} />
          {/* Phones: the aside is hidden, so the stay summary (and any Reserve message) shows here. */}
          <div className={styles.phoneOnly}>
            <BookingCard stay={stay} viewer={viewer} reserve={reserve} inline />
          </div>
        </DetailSection>
        <DetailSection id="policies" title="Policies">
          <Policies hotel={hotel} currency={stay.currency} />
        </DetailSection>
        <DetailSection id="reviews" title="Reviews">
          <Reviews hotel={hotel} viewer={viewer} stayHref={stay.href} />
        </DetailSection>
      </DetailLayout>
    </div>
  );
}

function HotelMeta({ hotel }: { hotel: Hotel }) {
  return (
    <span className={styles.meta}>
      {hotel.starRating ? <span>{hotel.starRating}-star hotel</span> : null}
      <span>{hotel.address}</span>
      {hotel.reviewCount > 0 ? (
        // The "·" separator is drawn before each item; the span keeps it outside the link's underline.
        <span>
          <a href="#reviews" className={styles.metaRating}>
            <Icon name="star" size={16} className={styles.star} />
            <span className="dg-sr-only">Guest rating </span>
            {hotel.avgRating.toFixed(1)} ({hotel.reviewCount} {hotel.reviewCount === 1 ? "review" : "reviews"})
          </a>
        </span>
      ) : (
        <span>No reviews yet</span>
      )}
    </span>
  );
}

/**
 * BON-02 · Save to favourites, travelers only. It flips at once and says so with an Undo toast;
 * requests run one after another so quick toggles settle in order, and a failure flips it back.
 */
function SaveButton({ hotelId, viewer, initialSaved, signInNext }: { hotelId: string; viewer: Viewer; initialSaved: boolean; signInNext: string }) {
  const { toast } = useToast();
  const [saved, setSaved] = useState(initialSaved);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  if (!viewer) return <ButtonLink href={signInHref(signInNext)} iconStart="heart">Save</ButtonLink>;
  if (viewer.role !== "TRAVELER") return null;

  function change(next: boolean) {
    setSaved(next);
    toast({
      title: next ? "Saved to your favourites" : "Removed from your favourites",
      tone: "success",
      action: { label: "Undo", onAction: () => change(!next) },
    });
    queue.current = queue.current
      .then(() =>
        next
          ? api("/favourites", { method: "POST", body: { targetType: "HOTEL", targetId: hotelId } })
          : api(`/favourites/HOTEL/${hotelId}`, { method: "DELETE" }),
      )
      .catch(() => {
        setSaved(!next);
        toast({ title: "We couldn't update your favourites", tone: "danger", action: { label: "Try again", onAction: () => change(next) } });
      });
  }

  // The visible label carries the state ("Save" / "Saved"), so no aria-pressed on top of it. Saved shows
  // the same heart filled: Icon passes `fill` through, and Button's iconStart can't, so the icon sits in the label.
  return (
    <Button onClick={() => change(!saved)}>
      <span className={styles.saveLabel}>
        <Icon name="heart" fill={saved ? "currentColor" : "none"} />
        {saved ? "Saved" : "Save"}
      </span>
    </Button>
  );
}

/**
 * Up to 5 photos; a broken one (/uploads isn't served on this origin yet) shows a neutral placeholder.
 * No photos at all: a short band, so the hotel's details stay above the fold.
 */
function Gallery({ name, images }: { name: string; images: HotelImage[] }) {
  const shown = images.slice(0, 5);
  if (!shown.length) {
    return (
      <p className={styles.noPhotos}>
        <Icon name="image" size={20} />
        No photos yet
      </p>
    );
  }
  return (
    <ul className={cx(styles.gallery, shown.length === 1 && styles.gallerySingle)}>
      {shown.map((image, i) => (
        <li key={image.id} className={i === 0 ? styles.galleryMain : styles.galleryThumb}>
          <Photo url={image.url} alt={`${name}, photo ${i + 1} of ${shown.length}`} />
        </li>
      ))}
    </ul>
  );
}

function Photo({ url, alt }: { url: string; alt: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <Placeholder />;
  // eslint-disable-next-line @next/next/no-img-element -- a backend /uploads file; next.config.ts has no image setup for it yet
  return <img src={url} alt={alt} className={styles.photo} onError={() => setBroken(true)} />;
}

function Placeholder() {
  return (
    <span className={styles.placeholder} aria-hidden="true">
      <Icon name="hotel" size={32} />
    </span>
  );
}

function Overview({ hotel }: { hotel: Hotel }) {
  return (
    <div className={styles.overview}>
      {hotel.description ? <p className={styles.prose}>{hotel.description}</p> : null}
      {hotel.amenities.length ? (
        <>
          <h3 className={styles.subTitle}>Amenities</h3>
          <ul className={styles.amenities}>
            {hotel.amenities.map((amenity) => (
              <li key={amenity}>
                <Icon name="check" size={16} />
                {amenityLabel(amenity)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h3 className={styles.subTitle}>Check-in and check-out</h3>
      <dl className={styles.times}>
        <div>
          <dt>Check-in</dt>
          <dd>From {hotel.checkInTime}</dd>
        </div>
        <div>
          <dt>Check-out</dt>
          <dd>By {hotel.checkOutTime}</dd>
        </div>
      </dl>
      <p className={styles.muted}>Times are the hotel&apos;s local time.</p>
    </div>
  );
}

function Policies({ hotel, currency }: { hotel: Hotel; currency: string | undefined }) {
  const policy = hotel.cancellationPolicy;
  const fee = (minor: number) => (currency ? formatMoney(minor, currency) : "a fee");
  return (
    <div className={styles.policies}>
      <h3 className={styles.subTitle}>Cancellation</h3>
      {policy ? (
        <>
          <ul className={styles.policyList}>
            {policyLines(policy, fee).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {policy.description ? <p className={styles.prose}>{policy.description}</p> : null}
          <p className={styles.muted}>Counted to check-in at {hotel.checkInTime}, the hotel&apos;s local time.</p>
        </>
      ) : (
        <p className={styles.prose}>This hotel hasn&apos;t published a cancellation policy.</p>
      )}
      <h3 className={styles.subTitle}>House rules</h3>
      <p className={styles.prose}>{hotel.houseRules || "This hotel hasn't listed any house rules."}</p>
    </div>
  );
}
