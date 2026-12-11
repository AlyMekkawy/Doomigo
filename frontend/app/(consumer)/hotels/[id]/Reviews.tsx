"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { EmptyState } from "@/src/components/brand";
import { Pagination } from "@/src/components/layouts";
import { Alert, Badge, Button, ButtonLink, Dialog, Icon, RadioGroup, Skeleton, SkeletonGroup, SkeletonText, TextArea, useToast } from "@/src/components/ui";
import { api, ApiError, fieldErrors } from "@/src/lib/api";
import { ModerateContent } from "@/src/features/content-reports/ui/moderate-content";
import { formatDate } from "@/src/lib/format";
import { PAGE_SIZE, signInHref, type Hotel, type Page, type Review, type Viewer } from "./stay";
import styles from "./hotel.module.css";

type ReviewsPage = Page<Review> & { avgRating?: number; reviewCount?: number };

const REASONS = [
  { value: "SPAM", label: "Spam" },
  { value: "HARASSMENT", label: "Harassment or bullying" },
  { value: "HATE", label: "Hate speech" },
  { value: "INAPPROPRIATE", label: "Inappropriate content" },
  { value: "MISINFORMATION", label: "False or misleading" },
  { value: "OTHER", label: "Something else" },
] as const;
type Reason = (typeof REASONS)[number]["value"] | "";

const MAX_DETAILS = 1000;

/**
 * C-05 · Reviews (HTL-24): the rating summary and the visible reviews, newest first, 10 per page,
 * each with the hotel's replies (HTL-26) and a Report action (GEN-09).
 */
export function Reviews({ hotel, viewer, stayHref }: { hotel: Hotel; viewer: Viewer; stayHref: string }) {
  const router = useRouter();
  const regionRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: ReviewsPage; failed?: boolean }>({ key: "1|0", data: hotel.reviews });
  const [slowKey, setSlowKey] = useState<string | null>(null);
  // The dialog stays mounted and opens and closes, so the browser returns focus to the Report button.
  const [target, setTarget] = useState<Review | null>(null);
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(0);

  const key = `${page}|${reload}`;
  const needsFetch = result.key !== key;

  useEffect(() => {
    if (!needsFetch) return;
    let live = true;
    const slow = setTimeout(() => live && setSlowKey(key), 300);
    api<ReviewsPage>(`/hotels/${hotel.id}/reviews`, { query: { page } })
      .then((data) => {
        if (!live) return;
        const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        if (data.items.length === 0 && page > last) return setPage(last);
        setResult({ key, data });
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (err instanceof ApiError && err.status === 404) return router.refresh();
        setResult({ key, failed: true });
      });
    return () => {
      live = false;
      clearTimeout(slow);
    };
  }, [hotel.id, key, needsFetch, page, router]);

  const current = result.key === key ? result : null;
  const avg = current?.data?.avgRating ?? hotel.avgRating;
  const count = current?.data?.reviewCount ?? hotel.reviewCount;

  function goToPage(next: number) {
    setPage(next);
    regionRef.current?.focus();
  }

  function report(review: Review) {
    setTarget(review);
    setOpened((n) => n + 1); // a fresh form each time
    setOpen(true);
  }

  let content;
  if (current?.data) {
    content = current.data.total === 0 ? (
      <EmptyState compact icon="star" headingLevel={3} title="No reviews yet" description="Guests can review a hotel after their stay." />
    ) : (
      <ol className={styles.reviewList}>
        {current.data.items.map((review) => (
          <li key={review.id}>
            <ReviewItem onModerated={() => setReload((n) => n + 1)} review={review} hotelName={hotel.name} viewer={viewer} signInNext={`${stayHref}#reviews`} onReport={() => report(review)} />
          </li>
        ))}
      </ol>
    );
  } else if (current?.failed) {
    content = (
      <Alert tone="danger" title="We couldn't load the reviews" action={<Button size="sm" onClick={() => setReload((n) => n + 1)}>Try again</Button>}>
        Check your connection, then try again.
      </Alert>
    );
  } else if (slowKey === key) {
    content = <ReviewsSkeleton />;
  }

  return (
    <div className={styles.reviews}>
      {count > 0 ? (
        <p className={styles.ratingSummary}>
          <Icon name="star" size={20} className={styles.star} />
          <strong>
            <span className="dg-sr-only">Average rating </span>
            {avg.toFixed(1)}
          </strong>
          <span>
            · {count} {count === 1 ? "review" : "reviews"}
          </span>
        </p>
      ) : null}
      <div ref={regionRef} tabIndex={-1} aria-label="Reviews" aria-busy={!current} className={styles.region}>
        {content}
      </div>
      {current?.data && current.data.total > PAGE_SIZE ? (
        <Pagination page={page} pageSize={PAGE_SIZE} total={current.data.total} onPageChange={goToPage} />
      ) : null}
      <ReportDialog
        key={opened}
        open={open}
        review={target}
        onClose={(gone) => {
          setOpen(false);
          if (gone) setReload((n) => n + 1);
        }}
      />
    </div>
  );
}

function ReviewItem({ review, hotelName, viewer, signInNext, onReport, onModerated }: { review: Review; hotelName: string; viewer: Viewer; signInNext: string; onReport: () => void; onModerated: () => void }) {
  const titleId = `review-${review.id}`;
  const reportLabel = `Report the review by ${review.authorName}`;
  return (
    <article className={styles.review} aria-labelledby={titleId}>
      <header className={styles.reviewHead}>
        <h3 id={titleId} className={styles.reviewAuthor}>{review.authorName}</h3>
        <p className={styles.reviewMeta}>
          <span className={styles.reviewRating}>
            <Icon name="star" size={16} className={styles.star} />
            <span aria-hidden="true">{review.rating}/5</span>
            <span className="dg-sr-only">Rated {review.rating} out of 5</span>
          </span>
          <span aria-hidden="true">·</span>
          <time dateTime={review.createdAt}>{formatDate(review.createdAt)}</time>
          {review.editedAt ? <span>· Edited</span> : null}
        </p>
        {review.isHidden ? <Badge tone="warning" icon="eye">Hidden, only you can see it</Badge> : null}
      </header>
      {review.text ? <p className={styles.reviewText}>{review.text}</p> : <p className={styles.muted}>Rated without a written review.</p>}
      {review.replies.map((reply) => (
        <div key={reply.id} className={styles.reply}>
          <p className={styles.replyHead}>
            Reply from {hotelName} · <time dateTime={reply.createdAt}>{formatDate(reply.createdAt)}</time>
          </p>
          <p className={styles.reviewText}>{reply.text}</p>
        </div>
      ))}
      <div className={styles.reviewActions}>
        {viewer?.role === "TRAVELER" ? (
          <Button variant="ghost" iconStart="flag" aria-label={reportLabel} onClick={onReport}>Report</Button>
        ) : viewer ? null : (
          <ButtonLink variant="ghost" iconStart="flag" aria-label={reportLabel} href={signInHref(signInNext)}>Report</ButtonLink>
        )}
        <ModerateContent type="REVIEW" id={review.id} hidden={review.isHidden} onDone={onModerated} />
      </div>
    </article>
  );
}

type Outcome = { tone: "info" | "warning"; title: string; body?: string; gone?: boolean };

/**
 * GEN-09 · Report a review: a reason and optional details. Results the user can't change (already
 * reported, their own review, the review gone) replace the form, leaving only Close.
 */
function ReportDialog({ open, review, onClose }: { open: boolean; review: Review | null; onClose: (gone: boolean) => void }) {
  const formId = useId();
  const reasonErrorId = useId();
  const { toast } = useToast();
  const [reason, setReason] = useState<Reason>("");
  const [details, setDetails] = useState("");
  const [errors, setErrors] = useState<{ reason?: string; details?: string }>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review) return;
    if (!reason) {
      setErrors({ reason: "Choose a reason" });
      return event.currentTarget.querySelector<HTMLInputElement>('input[type="radio"]')?.focus();
    }
    setBusy(true);
    setErrors({});
    setFailed(false);
    try {
      await api("/reports", { method: "POST", body: { targetType: "REVIEW", targetId: review.id, reason, details: details.trim() || undefined } });
      onClose(false);
      toast({ title: "Thanks for reporting this review", description: "Our team will look at it.", tone: "success" });
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError) {
        if (err.code === "ALREADY_REPORTED") return setOutcome({ tone: "info", title: "You've already reported this review", body: "Our team will look at it." });
        if (err.code === "CANNOT_REPORT_OWN_CONTENT") return setOutcome({ tone: "warning", title: "You can't report your own review" });
        if (err.status === 404) return setOutcome({ tone: "warning", title: "This review isn't available any more", gone: true });
        if (err.code === "VALIDATION_FAILED") {
          const found = fieldErrors(err);
          if (found.reason || found.details) {
            return setErrors({ reason: found.reason ? "Choose a reason" : undefined, details: found.details ? "Keep the details to 1,000 characters" : undefined });
          }
        }
      }
      setFailed(true);
    }
  }

  const close = () => onClose(Boolean(outcome?.gone));

  return (
    <Dialog
      open={open}
      onClose={close}
      dismissible={!busy}
      title="Report this review"
      description={outcome ? undefined : "Tell us what's wrong. Our team checks every report."}
      footer={
        outcome ? (
          <Button onClick={close}>Close</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" form={formId} variant="primary" loading={busy} loadingLabel="Sending…">Send report</Button>
          </>
        )
      }
    >
      {outcome ? (
        // Alert's own warning icon is a clock; a warning sign fits these outcomes better.
        <Alert tone={outcome.tone} icon={outcome.tone === "warning" ? "warning" : undefined} title={outcome.title}>{outcome.body}</Alert>
      ) : (
        <form id={formId} noValidate onSubmit={submit} className={styles.reportForm}>
          {failed ? <Alert tone="danger" title="We couldn't send your report">Please try again.</Alert> : null}
          <div>
            <RadioGroup<Reason>
              legend="Reason"
              options={[...REASONS]}
              value={reason}
              onChange={(value) => {
                setReason(value);
                setErrors((e) => ({ ...e, reason: undefined }));
              }}
            />
            {errors.reason ? (
              <p id={reasonErrorId} className={styles.fieldError} role="alert">
                <Icon name="error" size={16} />
                {errors.reason}
              </p>
            ) : null}
          </div>
          <TextArea
            label="Details"
            optional
            help="Up to 1,000 characters."
            maxLength={MAX_DETAILS}
            rows={4}
            value={details}
            error={errors.details}
            onChange={(e) => setDetails(e.target.value)}
          />
        </form>
      )}
    </Dialog>
  );
}

function ReviewsSkeleton() {
  return (
    <SkeletonGroup label="Loading reviews">
      <div className={styles.reviewList}>
        {[0, 1, 2].map((i) => (
          <div key={i} className={styles.review}>
            <Skeleton width="30%" height={18} />
            <SkeletonText lines={2} />
          </div>
        ))}
      </div>
    </SkeletonGroup>
  );
}
