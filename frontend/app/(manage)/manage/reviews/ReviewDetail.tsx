"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { Alert, Button, Icon, TextArea } from "@/src/components/ui";
import { cx } from "@/src/lib/cx";
import { formatDate, formatTime } from "@/src/lib/format";
import { MAX_REPLIES, MAX_REPLY_LENGTH, type HotelReview } from "./reviews-query";
import styles from "./HotelReviews.module.css";

const viewerZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const day = (instant: string) => formatDate(instant, viewerZone());
const when = (instant: string) => `${day(instant)} at ${formatTime(instant, viewerZone())}`;

// ACC-12: the API names a deactivated reviewer "Deleted user" (DELETED_USER_NAME in users.service.ts).
// shortcut: matches the name, so a guest really called "Deleted user" reads as closed; use an author flag if the API adds one.
const DELETED_USER_NAME = "Deleted user";

/** Who is told about a reply: a closed account gets no notification. */
export const notifiedLine = (review: HotelReview) =>
  review.authorName === DELETED_USER_NAME
    ? "This guest's account is closed, so nobody is notified."
    : `${review.authorName} gets ${review.replies.length ? "another" : "a"} notification.`;

/** Five stars, read out as one phrase ("Rated 4 out of 5"); never colour alone. */
export function Stars({ rating }: { rating: number }) {
  return (
    <span className={styles.stars} role="img" aria-label={`Rated ${rating} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Icon key={n} name="star" size={16} className={cx(styles.star, n <= rating && styles.starOn)} />
      ))}
    </span>
  );
}

/** The review in full, then the hotel's replies, oldest first. */
export function ReviewDetail({ review, onBack }: { review: HotelReview; onBack: () => void }) {
  return (
    <article className={styles.detail} aria-labelledby="review-heading">
      <Button variant="ghost" size="sm" iconStart="chevronLeft" className={styles.back} onClick={onBack}>
        Back to reviews
      </Button>
      <header className={styles.detailHead}>
        <h2 id="review-heading" tabIndex={-1} className={styles.author}>{review.authorName}</h2>
        <div className={styles.detailMeta}>
          <Stars rating={review.rating} />
          <span>{review.rating} out of 5</span>
          <span aria-hidden="true">·</span>
          <time dateTime={review.createdAt}>{day(review.createdAt)}</time>
          {review.editedAt ? <span>(edited {day(review.editedAt)})</span> : null}
        </div>
      </header>
      {review.text ? (
        <p className={styles.reviewText}>{review.text}</p>
      ) : (
        <p className={styles.noText}>No written review, only a rating.</p>
      )}
      <section aria-labelledby="replies-heading" className={styles.replies}>
        <h3 id="replies-heading" className={styles.repliesTitle}>
          {review.replies.length ? `Your replies (${review.replies.length})` : "Your replies"}
        </h3>
        {review.replies.length ? (
          <ol className={styles.replyList}>
            {review.replies.map((reply) => (
              <li key={reply.id} className={styles.reply}>
                <p className={styles.replyText}>{reply.text}</p>
                <time dateTime={reply.createdAt} className={styles.replyTime}>{when(reply.createdAt)}</time>
              </li>
            ))}
          </ol>
        ) : (
          <p className={styles.noText}>Your hotel hasn&apos;t replied yet.</p>
        )}
      </section>
    </article>
  );
}

export type ReplyComposerProps = {
  review: HotelReview;
  draft: string;
  onDraftChange: (text: string) => void;
  error?: string;
  sending: boolean;
  /** 409 REPLY_LIMIT_REACHED, or the thread already holds the most replies allowed. */
  limitReached: boolean;
  onSubmit: () => void;
};

/** The reply box's id, so the page can move focus to it (A9: after a decision, the next item). */
export const REPLY_FIELD_ID = "review-reply";

/** The A9 decision bar for reviews: one reply box. Sending is the page's only primary action. */
export function ReplyComposer({ review, draft, onDraftChange, error, sending, limitReached, onSubmit }: ReplyComposerProps) {
  const full = limitReached || review.replies.length >= MAX_REPLIES;
  // Replies can't be deleted and each one notifies again, so an answered review asks before opening the box.
  const [open, setOpen] = useState(review.replies.length === 0 || draft !== "");
  const sendOnCtrlEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!sending && !full) onSubmit();
  };

  if (full) {
    return (
      <Alert tone="info" title="This review has the most replies allowed" className={styles.composer}>
        A review can have up to {MAX_REPLIES} replies from your hotel, and this one has reached that.
      </Alert>
    );
  }

  if (!open) {
    return (
      <div className={styles.composerActions}>
        <Button iconStart="blog" onClick={() => setOpen(true)}>Add another reply</Button>
      </div>
    );
  }

  return (
    <form className={styles.composer} onSubmit={submit} noValidate aria-label={`Reply to ${review.authorName}`}>
      <TextArea
        id={REPLY_FIELD_ID}
        label={review.replies.length ? "Add a follow-up reply" : "Reply as your hotel"}
        autoFocus={review.replies.length > 0 && draft === ""}
        hint={`${draft.length.toLocaleString("en")}/${MAX_REPLY_LENGTH.toLocaleString("en")}`}
        help={`${notifiedLine(review)} Replies show under the review on your hotel's page, signed as the hotel, and can't be deleted. Ctrl+Enter (⌘+Enter on Mac) sends.`}
        rows={3}
        maxLength={MAX_REPLY_LENGTH}
        value={draft}
        error={error}
        disabled={sending}
        onChange={(e) => onDraftChange(e.target.value)}
        onKeyDown={sendOnCtrlEnter}
      />
      <div className={styles.composerActions}>
        <Button type="submit" variant="primary" iconStart="blog" loading={sending} loadingLabel="Sending…">
          Send reply
        </Button>
      </div>
    </form>
  );
}
