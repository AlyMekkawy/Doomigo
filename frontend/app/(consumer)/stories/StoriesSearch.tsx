"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import { ErrorState, FilterGroup, SearchLayout, type ActiveFilter } from "@/src/components/layouts";
import { Alert, Button, ButtonLink, Card, Icon, Skeleton, SkeletonGroup, SkeletonText, TextField, stretchedLink } from "@/src/components/ui";
import { ApiError, fieldErrors } from "@/src/lib/api";
import { formatDate } from "@/src/lib/format";
import styles from "./stories.module.css";

// GET /api/posts (blog.controller.ts). The limits mirror the backend's ListPostsQueryDto.
export type PostListItem = {
  id: string;
  slug: string;
  title: string;
  author: { id: string; name: string };
  publishedAt: string;
  tags: string[];
  thumbnail: string | null;
  likeCount: number;
  commentCount: number;
  excerpt: string;
};
type Paginated<T> = { items: T[]; page: number; limit: number; total: number };

export const PAGE_SIZE = 10;
const MAX_QUERY_LENGTH = 100;
const MAX_TAG_CHIPS = 12;

export type Filters = { q: string; tag: string; page: number };
/** What the server's search returned: the page of stories, or the error as plain data (it crosses to the client). */
export type StoriesResult = { data: Paginated<PostListItem> } | { error: { status: number; code: string; message: string; details?: unknown } };

// Server-rendered, so dates print in one fixed zone (the platform's, Egypt) on the server and in the browser.
const TIME_ZONE = "Africa/Cairo";

export function readFilters(params: Record<string, string | string[] | undefined>): Filters {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const page = Number.parseInt(one(params.page), 10);
  return {
    q: one(params.q).trim(),
    tag: one(params.tag).trim().toLowerCase(),
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
}

function storiesHref(pathname: string, { q, tag, page }: Filters): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (tag) params.set("tag", tag);
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

/**
 * The tag rail only grows: chips already shown keep their place, tags from new results join at the
 * end (most used first) up to MAX_TAG_CHIPS, and the active tag is always there.
 * shortcut: built from results seen so far, because the API has no "list all tags" endpoint; switch to it if one is added.
 */
function mergeTags(prev: string[], items: PostListItem[], active: string): string[] {
  const counts = new Map<string, number>();
  for (const post of items) for (const t of post.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
  const next = [...prev];
  for (const t of ranked) if (next.length < MAX_TAG_CHIPS && !next.includes(t)) next.push(t);
  return active && !next.includes(active) ? [active, ...next] : next;
}

/** C-08 · Renders the search the server ran (dynamic SSR, docs/RENDERING.md); a change of filters re-renders the server page. */
export function StoriesSearch({ filters, result }: { filters: Filters; result: StoriesResult }) {
  const router = useRouter();
  const pathname = usePathname();
  const { q, tag } = filters;
  const [loading, startTransition] = useTransition();

  // The tag rail grows with each result the server sends (see mergeTags).
  const [tags, setTags] = useState(() => ("data" in result ? mergeTags([], result.data.items, tag) : []));
  const [seen, setSeen] = useState(result);
  if (seen !== result) {
    setSeen(result);
    if ("data" in result) setTags(mergeTags(tags, result.data.items, tag));
  }

  const navigate = (href: string) => startTransition(() => router.push(href, { scroll: false }));
  const go = (next: Partial<Filters>) => navigate(storiesHref(pathname, { ...filters, page: 1, ...next }));

  const data = loading || !("data" in result) ? undefined : result.data;
  const error = loading || !("error" in result) ? undefined : new ApiError(result.error.status, result.error.code, result.error.message, result.error.details);
  const invalid = error?.code === "VALIDATION_FAILED" ? fieldErrors(error) : {};
  const queryError = invalid.q ? `Use ${MAX_QUERY_LENGTH} characters or fewer.` : undefined;

  const activeFilters: ActiveFilter[] = [
    ...(q ? [{ id: "q", label: `Search: "${q}"`, onRemove: () => go({ q: "" }) }] : []),
    ...(tag ? [{ id: "tag", label: `Tag: ${tag}`, onRemove: () => go({ tag: "" }) }] : []),
  ];
  const clearAll = () => navigate(pathname);

  const resultsLabel = loading ? "Loading stories" : error ? "Stories didn't load" : plural(data?.total ?? 0, "story", "stories");
  // The backend picks the order (blog.service.ts): newest first, or by likes + comments when searching (BLG-09).
  const order = data?.total ? <p className={styles.order}>{q ? "Most liked and discussed first" : "Newest first"}</p> : undefined;

  return (
    <SearchLayout
      summary={<SearchForm initial={q} error={queryError} onSearch={(next) => go({ q: next })} />}
      filters={tags.length ? <TagFilter tags={tags} active={tag} onChange={(next) => go({ tag: next })} /> : undefined}
      resultsLabel={resultsLabel}
      sort={order}
      activeFilters={activeFilters}
      onClearFilters={activeFilters.length ? clearAll : undefined}
      showResultsLabel={data ? `Show ${plural(data.total, "story", "stories")}` : "Show stories"}
    >
      {loading ? (
        <ResultsSkeleton />
      ) : error ? (
        <ResultsError error={error} hasFilters={activeFilters.length > 0} onRetry={() => startTransition(() => router.refresh())} onClear={clearAll} />
      ) : data && data.items.length ? (
        <>
          <ul className={styles.grid}>
            {data.items.map((post) => <StoryCard key={post.id} post={post} timeZone={TIME_ZONE} tagHref={(t) => storiesHref(pathname, { q: "", tag: t, page: 1 })} />)}
          </ul>
          <Pagination pathname={pathname} filters={filters} total={data.total} />
        </>
      ) : data && data.total > 0 ? (
        <EmptyState
          compact
          icon="search"
          title="There are no stories on this page"
          description={`The results end at page ${Math.ceil(data.total / PAGE_SIZE)}.`}
          actions={<ButtonLink href={storiesHref(pathname, { ...filters, page: 1 })}>Go to the first page</ButtonLink>}
        />
      ) : activeFilters.length ? (
        <EmptyState
          scene="noResults"
          title="No stories match your search"
          description="Try another word, or remove a filter. Search looks at titles, tags and author names."
          actions={<Button onClick={clearAll}>Clear search</Button>}
        />
      ) : (
        <EmptyState
          scene="wishlist"
          title="No stories yet"
          description="Be the first to write about a trip: where you went, what you did, and what you'd tell a friend."
          actions={<ButtonLink href="/stories/new" iconStart="pen">Write a story</ButtonLink>}
        />
      )}
    </SearchLayout>
  );
}

function SearchForm({ initial, error, onSearch }: { initial: string; error?: string; onSearch: (q: string) => void }) {
  const [draft, setDraft] = useState(initial);
  // Follow the URL when it changes from outside (Back, a removed chip) without remounting,
  // so the input keeps focus after a search.
  const [synced, setSynced] = useState(initial);
  if (synced !== initial) {
    setSynced(initial);
    setDraft(initial);
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSearch(draft.trim());
  };
  return (
    <form role="search" className={styles.search} onSubmit={submit}>
      <TextField
        label="Search stories"
        help="Title, tag or author name"
        type="search"
        optional
        maxLength={MAX_QUERY_LENGTH}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        error={error}
        className={styles.searchField}
      />
      <Button type="submit" variant="primary" iconStart="search" className={styles.searchButton}>Search</Button>
    </form>
  );
}

function TagFilter({ tags, active, onChange }: { tags: string[]; active: string; onChange: (tag: string) => void }) {
  return (
    <FilterGroup legend="Tags">
      <ul className={styles.tagChips}>
        {tags.map((t) => (
          <li key={t}>
            <button type="button" aria-pressed={t === active} className={styles.tagChip} onClick={() => onChange(t === active ? "" : t)}>
              {t === active ? <Icon name="check" size={16} /> : null}
              {t}
            </button>
          </li>
        ))}
      </ul>
    </FilterGroup>
  );
}

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * A story in a list. `showAuthor={false}` on the author's own page, where the name would link to itself.
 * Server-rendered lists pass a fixed `timeZone`, so the server and the browser print the same date.
 */
export function StoryCard({ post, tagHref, showAuthor = true, timeZone }: { post: PostListItem; tagHref: (tag: string) => string; showAuthor?: boolean; timeZone?: string }) {
  return (
    <li className={styles.item}>
      <Card as="article" interactive padding="none" className={styles.card}>
        {post.thumbnail ? (
          // Backend uploads come through the /uploads rewrite; next/image is not set up for them.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={post.thumbnail} alt="" loading="lazy" className={styles.thumb} />
        ) : null}
        <div className={styles.body}>
          <h2 className={styles.title}>
            <Link href={`/stories/${post.id}`} className={stretchedLink}>{post.title}</Link>
          </h2>
          <p className={styles.meta}>
            {showAuthor ? <><Link href={`/authors/${post.author.id}`} className={styles.raised}>{post.author.name}</Link> · </> : null}<time dateTime={post.publishedAt}>{formatDate(post.publishedAt, timeZone ?? localZone())}</time>
          </p>
          {post.excerpt ? <p className={styles.excerpt}>{post.excerpt}</p> : null}
          {post.tags.length ? (
            // BLG-08: each tag opens the stories with that tag; it sits above the card's stretched link.
            <ul className={styles.cardTags} aria-label="Tags">
              {post.tags.map((t) => (
                <li key={t}>
                  <Link href={tagHref(t)} className={styles.raised} aria-label={`Stories tagged ${t}`}><span>{t}</span></Link>
                </li>
              ))}
            </ul>
          ) : null}
          <p className={styles.counts}>
            <span><Icon name="heart" size={16} />{plural(post.likeCount, "like", "likes")}</span>
            <span><Icon name="blog" size={16} />{plural(post.commentCount, "comment", "comments")}</span>
          </p>
        </div>
      </Card>
    </li>
  );
}

function Pagination({ pathname, filters, total }: { pathname: string; filters: Filters; total: number }) {
  const pages = Math.ceil(total / PAGE_SIZE);
  if (pages <= 1) return null;
  const { page } = filters;
  return (
    <nav aria-label="Pages" className={styles.pager}>
      {page > 1 ? (
        <ButtonLink href={storiesHref(pathname, { ...filters, page: page - 1 })} iconStart="chevronLeft">Previous</ButtonLink>
      ) : (
        <Button iconStart="chevronLeft" disabled>Previous</Button>
      )}
      <span className={styles.pageCount}>Page {Math.min(page, pages)} of {pages}</span>
      {page < pages ? (
        <ButtonLink href={storiesHref(pathname, { ...filters, page: page + 1 })} iconEnd="chevronRight">Next</ButtonLink>
      ) : (
        <Button iconEnd="chevronRight" disabled>Next</Button>
      )}
    </nav>
  );
}

function ResultsError({ error, hasFilters, onRetry, onClear }: { error: ApiError; hasFilters: boolean; onRetry: () => void; onClear: () => void }) {
  if (error.code === "VALIDATION_FAILED") {
    return (
      <Alert tone="danger" title="We couldn't run that search" action={hasFilters ? <Button size="sm" onClick={onClear}>Clear search</Button> : undefined}>
        Searches can be up to {MAX_QUERY_LENGTH} characters and tags up to 30. Change the search and try again.
      </Alert>
    );
  }
  if (error.code === "NETWORK_ERROR") {
    return <ErrorState scene="offline" title="We couldn't reach Doomigo" description="Check your connection and try again." onRetry={onRetry} retryVariant="secondary" />;
  }
  // Search is this view's one primary button, so Try again is secondary.
  return <ErrorState scene="serverError" title="We couldn't load stories" onRetry={onRetry} retryVariant="secondary" />;
}

function ResultsSkeleton() {
  return (
    <SkeletonGroup label="Loading stories" className={styles.skeleton}>
      <ul className={styles.grid}>
        {Array.from({ length: 4 }, (_, i) => (
          <li key={i} className={styles.item}>
            <Card padding="standard" className={styles.skeletonCard}>
              <Skeleton height={22} width="80%" />
              <Skeleton height={14} width="45%" />
              <SkeletonText lines={3} />
            </Card>
          </li>
        ))}
      </ul>
    </SkeletonGroup>
  );
}

