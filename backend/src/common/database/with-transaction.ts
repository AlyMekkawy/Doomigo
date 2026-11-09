import type { ClientSession, Connection } from 'mongoose';

import {
  TRANSACTION_RETRY_BASE_DELAY_MS,
  TRANSACTION_RETRY_DEADLINE_MS,
  TRANSACTION_RETRY_MAX_DELAY_MS,
} from '../../config/business.constants';

// SCHEMA.md §10.1: multi-document writes run in a transaction that is retried on
// TransientTransactionError (the whole transaction) and UnknownTransactionCommitResult
// (the commit only). Concurrent writers to the same document (e.g. a post's
// commentCount) get an immediate WriteConflict, so retries are bounded by time, not by
// count, and wait a jittered, growing delay to spread the writers out.

const TRANSIENT_TRANSACTION_ERROR = 'TransientTransactionError';
const UNKNOWN_COMMIT_RESULT = 'UnknownTransactionCommitResult';

export interface TransactionOptions {
  // Stop retrying once this many milliseconds have passed since the first attempt.
  deadlineMs?: number;
}

const hasLabel = (error: unknown, label: string): boolean => {
  const candidate = error as {
    hasErrorLabel?: (label: string) => boolean;
    errorLabels?: unknown;
  } | null;
  if (typeof candidate?.hasErrorLabel === 'function') {
    return candidate.hasErrorLabel(label);
  }
  return (
    Array.isArray(candidate?.errorLabels) &&
    candidate.errorLabels.includes(label)
  );
};

const backoff = (retry: number) =>
  new Promise<void>((resolve) =>
    setTimeout(
      resolve,
      Math.random() *
        Math.min(
          TRANSACTION_RETRY_BASE_DELAY_MS * 2 ** retry,
          TRANSACTION_RETRY_MAX_DELAY_MS,
        ),
    ),
  );

// Runs `fn` in a transaction and commits it. Any other error thrown by `fn` aborts the
// transaction and is rethrown unchanged (e.g. a NotFoundException still maps to 404).
export async function withTransaction<T>(
  connection: Connection,
  fn: (session: ClientSession) => Promise<T>,
  { deadlineMs = TRANSACTION_RETRY_DEADLINE_MS }: TransactionOptions = {},
): Promise<T> {
  const deadline = Date.now() + deadlineMs;
  const canRetry = (error: unknown, label: string) =>
    hasLabel(error, label) && Date.now() < deadline;

  const session = await connection.startSession();
  try {
    for (let retry = 0; ; retry++) {
      if (retry > 0) await backoff(retry);
      session.startTransaction();
      let result: T;
      try {
        result = await fn(session);
      } catch (error) {
        // A failed abort must not hide the error that caused it (e.g. a 404 or 409).
        if (session.inTransaction()) {
          try {
            await session.abortTransaction();
          } catch {
            // The server drops an unfinished transaction on its own; keep the original error.
          }
        }
        if (canRetry(error, TRANSIENT_TRANSACTION_ERROR)) continue;
        throw error;
      }

      try {
        // The commit itself is retried when its outcome is unknown (with the same growing
        // wait, not in a tight loop); a transient commit failure reruns the whole transaction.
        for (let commitRetry = 0; ; commitRetry++) {
          if (commitRetry > 0) await backoff(commitRetry);
          try {
            await session.commitTransaction();
            return result;
          } catch (error) {
            if (canRetry(error, UNKNOWN_COMMIT_RESULT)) continue;
            throw error;
          }
        }
      } catch (error) {
        if (canRetry(error, TRANSIENT_TRANSACTION_ERROR)) continue;
        throw error;
      }
    }
  } finally {
    await session.endSession();
  }
}
