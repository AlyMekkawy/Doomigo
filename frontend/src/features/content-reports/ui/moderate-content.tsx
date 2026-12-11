"use client";

import { useState } from "react";
import { Button, ConfirmDialog, useToast } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { allStoriesChanged, storyChanged } from "@/src/lib/revalidate";
import { useSession } from "@/src/lib/session";

const NOUN = { BLOG_POST: "story", COMMENT: "comment", REVIEW: "review", ITINERARY: "itinerary" } as const;
type Action = "hide" | "delete";

export type ModerateContentProps = {
  type: keyof typeof NOUN;
  id: string;
  /** Already hidden: only Delete is offered. */
  hidden?: boolean;
  onDone: (action: Action) => void;
};

/** GEN-10: an admin hides or deletes any post, comment, review or itinerary where they read it. */
export function ModerateContent({ type, id, hidden = false, onDone }: ModerateContentProps) {
  const { user } = useSession();
  const { toast } = useToast();
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState<string>();
  if (user?.role !== "ADMIN") return null;
  const noun = NOUN[type];

  async function confirm() {
    if (!action) return;
    try {
      await api(`/admin/content/${type}/${id}${action === "hide" ? "/hide" : ""}`, { method: action === "hide" ? "PATCH" : "DELETE", ...(action === "hide" ? { body: {} } : {}) });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      return;
    }
    // Story pages are cached (C-09, ISR): rebuild them so the content disappears at once.
    await (type === "BLOG_POST" ? storyChanged(id) : type === "COMMENT" ? allStoriesChanged() : Promise.resolve()).catch(() => {});
    toast({ title: action === "hide" ? `The ${noun} is hidden` : `The ${noun} is deleted`, tone: "success" });
    setAction(null);
    onDone(action);
  }

  const open = (next: Action) => {
    setError(undefined);
    setAction(next);
  };

  return (
    <>
      {hidden ? null : <Button variant="ghost" iconStart="eye" onClick={() => open("hide")}>Hide {noun}</Button>}
      <Button variant="ghost" iconStart="trash" onClick={() => open("delete")}>Delete {noun}</Button>
      <ConfirmDialog
        open={action !== null}
        tone={action === "delete" ? "destructive" : "neutral"}
        title={action === "delete" ? `Delete this ${noun}?` : `Hide this ${noun}?`}
        body={action === "delete" ? "It's removed for everyone and can't be restored. The author is notified." : "Only its author and admins will still see it. The author is notified."}
        confirmLabel={action === "delete" ? `Delete ${noun}` : `Hide ${noun}`}
        cancelLabel="Cancel"
        busyLabel="Working…"
        error={error}
        onCancel={() => setAction(null)}
        onConfirm={confirm}
      />
    </>
  );
}
