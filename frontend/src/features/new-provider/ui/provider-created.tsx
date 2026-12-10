"use client";

import { useEffect, useRef } from "react";
import { PageHeader } from "@/src/components/layouts";
import { Alert, Button, ButtonLink } from "@/src/components/ui";
import { amenityLabel, zoneLabel } from "../domain/provider.rules";
import type { CreatedProvider } from "../domain/provider.types";
import styles from "./new-provider-form.module.css";

function stars(rating: number | null): string {
  if (!rating) return "Not rated";
  return `${rating} ${rating === 1 ? "star" : "stars"}`;
}

/** Shown in place of the form once the hotel or airline exists. The list page isn't built yet, so we stay here. */
export function ProviderCreated({
  created,
  cityName,
  onAddAnother,
}: {
  created: CreatedProvider;
  /** The city as the admin picked it; the response only has its id. */
  cityName?: string;
  onAddAnother: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // The form was scrolled; start the result at the top, with focus on what happened.
  useEffect(() => {
    window.scrollTo(0, 0);
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  const name = created.type === "hotel" ? created.hotel.name : created.airline.name;
  const kind = created.type === "hotel" ? "hotel" : "airline";

  return (
    <div className={styles.created}>
      <PageHeader density="compact" title="New provider" />
      <section className={styles.createdCard} aria-labelledby="provider-created-title">
        <h2 id="provider-created-title" ref={headingRef} tabIndex={-1} className={styles.createdTitle}>
          {name} was created
        </h2>
        <Alert tone="success" title={`The ${kind} is ready`}>
          Next, add {kind === "airline" ? "an airline" : "a hotel"} moderator account linked to it, so someone can manage{" "}
          {created.type === "hotel" ? "its rooms and reservations" : "its flights"}.
        </Alert>

        {created.type === "hotel" ? (
          <dl className={styles.summaryList}>
            <div><dt>Name</dt><dd>{created.hotel.name}</dd></div>
            <div><dt>Address</dt><dd>{created.hotel.address}</dd></div>
            <div><dt>City</dt><dd>{cityName ?? created.hotel.cityId}, {new Intl.DisplayNames(["en"], { type: "region" }).of(created.hotel.countryCode) ?? created.hotel.countryCode}</dd></div>
            <div><dt>Time zone</dt><dd>{zoneLabel(created.hotel.timeZone)}</dd></div>
            <div><dt>Check-in</dt><dd className="dg-tnum">{created.hotel.checkInTime}</dd></div>
            <div><dt>Check-out</dt><dd className="dg-tnum">{created.hotel.checkOutTime}</dd></div>
            <div><dt>Rating</dt><dd>{stars(created.hotel.starRating)}</dd></div>
            <div><dt>Photos</dt><dd className="dg-tnum">{created.hotel.imageCount || "None"}</dd></div>
            <div className={styles.wide}>
              <dt>Amenities</dt>
              <dd>{created.hotel.amenities.length ? created.hotel.amenities.map(amenityLabel).join(", ") : "None listed"}</dd>
            </div>
          </dl>
        ) : (
          <dl className={styles.summaryList}>
            <div><dt>Name</dt><dd>{created.airline.name}</dd></div>
            <div><dt>Code</dt><dd className="dg-mono">{created.airline.code}</dd></div>
            <div><dt>Logo</dt><dd>{created.airline.hasLogo ? "Uploaded" : "None"}</dd></div>
            <div className={styles.wide}>
              <dt>Description</dt>
              <dd>{created.airline.description ?? "None"}</dd>
            </div>
          </dl>
        )}

        <div className={styles.createdActions}>
          <Button variant="secondary" iconStart="plus" onClick={onAddAnother}>
            Add another provider
          </Button>
          {/* shortcut: M-04 has no agreed way to preselect the provider; pass its type and id once that page defines one. */}
          <ButtonLink href="/manage/accounts/new" variant="primary" iconEnd="chevronRight">
            Add a moderator for it
          </ButtonLink>
        </div>
      </section>
    </div>
  );
}
