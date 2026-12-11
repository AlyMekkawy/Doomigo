"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { EmptyState } from "@/src/components/brand";
import { DetailLayout, PageHeader, Pagination } from "@/src/components/layouts";
import { ButtonLink, Icon } from "@/src/components/ui";
import { authorHref, AUTHOR_PAGE_SIZE, lastPage, rangeLabel, type AuthorQuery } from "@/src/features/authors/domain/author-page";
import { initials } from "@/src/features/seat-selection/domain/seat-map";
import { cx } from "@/src/lib/cx";
import { ItineraryCard, type ItineraryResult } from "../../itineraries/ItineraryCard";
import { makeCountryName, type Country } from "../../itineraries/ItinerarySearch";
import { StoryCard, type PostListItem } from "../../stories/StoriesSearch";
import storyStyles from "../../stories/stories.module.css";
import styles from "./author.module.css";

type Paginated<T> = { items: T[]; page: number; limit: number; total: number };

/** GET /api/authors/:id (authors.controller.ts). The email is never returned. */
export type AuthorPage = { id: string; name: string; joinedAt: string; posts: Paginated<PostListItem>; itineraries: Paginated<ItineraryResult> };

type Props = {
  author: { id: string; name: string; joinedAt: string };
  posts: Paginated<PostListItem>;
  itineraries: Paginated<ItineraryResult>;
  countries: Country[] | null;
  query: AuthorQuery;
  /** Countries from the author's newest public trips (author-page.ts footprint). */
  footprint: { codes: string[]; more: boolean };
};

// UTC so the server and the browser print the same month.
const joined = (iso: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));

/** C-10 · Author page (BLG-12): who they are and where they've planned trips, then their public itineraries and stories. */
export function AuthorView({ author, posts, itineraries, countries, query, footprint }: Props) {
  const router = useRouter();
  const countryName = makeCountryName(countries);
  const places = footprint.codes.map(countryName);
  const where = places.length
    ? `Has planned itineraries in ${footprint.more ? `${places.join(", ")} and more` : new Intl.ListFormat("en-GB", { type: "conjunction" }).format(places)}`
    : null;

  // After a page change, take the reader to that list's heading and say what's showing (focus would otherwise sit on the pager).
  const tripsHeading = useRef<HTMLHeadingElement>(null);
  const storiesHeading = useRef<HTMLHeadingElement>(null);
  const live = useRef<HTMLParagraphElement>(null);
  const { stories: storiesPage, trips: tripsPage } = query;
  const shown = useRef({ storiesPage, tripsPage });
  useEffect(() => {
    const before = shown.current;
    shown.current = { storiesPage, tripsPage };
    const moved = before.tripsPage !== tripsPage ? "trips" : before.storiesPage !== storiesPage ? "stories" : null;
    if (!moved) return;
    (moved === "trips" ? tripsHeading : storiesHeading).current?.focus();
    if (live.current) live.current.textContent = moved === "trips" ? rangeLabel("Public itineraries", tripsPage, itineraries.total) : rangeLabel("Stories", storiesPage, posts.total);
  }, [storiesPage, tripsPage, itineraries.total, posts.total]);

  const header = (
    <div className={styles.identity}>
      <span className={styles.stamp} aria-hidden="true">{initials(author.name)}</span>
      <PageHeader
        breadcrumbs={[{ label: "Stories", href: "/stories" }, { label: author.name }]}
        title={author.name}
        meta={
          <span className={styles.meta}>
            <span>Joined {joined(author.joinedAt)}</span>
            {where ? <span className={styles.where}><Icon name="pin" size={16} />{where}</span> : null}
          </span>
        }
      />
    </div>
  );

  if (posts.total === 0 && itineraries.total === 0) {
    return (
      <div className={styles.page}>
        <DetailLayout header={header}>
          <EmptyState
            scene="noTrips"
            title={`${author.name} hasn't published anything yet`}
            description="Their stories and public itineraries will show here once they share them."
            actions={<ButtonLink href="/stories" variant="primary">Browse stories</ButtonLink>}
          />
        </DetailLayout>
      </div>
    );
  }

  const go = (next: Partial<AuthorQuery>) => router.push(authorHref(author.id, { ...query, ...next }), { scroll: false });
  // An old link past the end: say so and offer the last page that has items.
  const pastEnd = (what: string, total: number, to: Partial<AuthorQuery>) => (
    <EmptyState
      compact
      icon="info"
      title={`There are no ${what} on this page`}
      description={`${author.name}'s ${what} end at page ${lastPage(total)}.`}
      actions={<ButtonLink href={authorHref(author.id, { ...query, ...to })}>Go to page {lastPage(total)}</ButtonLink>}
    />
  );

  return (
    <div className={styles.page}>
      <DetailLayout header={header}>
        <p ref={live} role="status" className="dg-sr-only" />
        <div className={styles.sections}>
          {itineraries.total > 0 ? (
            <Section id="trips" title="Public itineraries" total={itineraries.total} heading={tripsHeading}>
              {itineraries.items.length ? (
                <>
                  <ul className={cx(storyStyles.grid, styles.trips)}>
                    {itineraries.items.map((it) => (
                      <li key={it.id} className={storyStyles.item}>
                        <ItineraryCard itinerary={it} countryName={countryName} showAuthor={false} showStart />
                      </li>
                    ))}
                  </ul>
                  {itineraries.total > AUTHOR_PAGE_SIZE ? (
                    <Pagination size="md" page={tripsPage} pageSize={AUTHOR_PAGE_SIZE} total={itineraries.total} onPageChange={(p) => go({ trips: p })} />
                  ) : null}
                </>
              ) : (
                pastEnd("itineraries", itineraries.total, { trips: lastPage(itineraries.total) })
              )}
            </Section>
          ) : null}

          {posts.total > 0 ? (
            <Section id="stories" title="Stories" total={posts.total} heading={storiesHeading}>
              {posts.items.length ? (
                <>
                  {/* The newest story leads page 1, which also keeps ten cards from leaving one alone on the last row. */}
                  <ul className={cx(storyStyles.grid, storiesPage === 1 && posts.items.length > 3 && styles.lead)}>
                    {posts.items.map((post) => (
                      <StoryCard key={post.id} post={post} showAuthor={false} timeZone="UTC" tagHref={(tag) => `/stories?tag=${encodeURIComponent(tag)}`} />
                    ))}
                  </ul>
                  {posts.total > AUTHOR_PAGE_SIZE ? (
                    <Pagination size="md" page={storiesPage} pageSize={AUTHOR_PAGE_SIZE} total={posts.total} onPageChange={(p) => go({ stories: p })} />
                  ) : null}
                </>
              ) : (
                pastEnd("stories", posts.total, { stories: lastPage(posts.total) })
              )}
            </Section>
          ) : null}
        </div>
      </DetailLayout>
    </div>
  );
}

function Section({ id, title, total, heading, children }: { id: string; title: string; total: number; heading: RefObject<HTMLHeadingElement | null>; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className={styles.section}>
      {/* tabIndex -1: focus lands here after a page change. */}
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className={styles.h2}>
        {title} <span className={styles.count}>{total.toLocaleString("en")}</span>
      </h2>
      {children}
    </section>
  );
}
