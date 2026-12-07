"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PageHeader, SettingsLayout } from "@/src/components/layouts";
import { Button, ConfirmDialog } from "@/src/components/ui";
import { ApiError } from "@/src/lib/api";
import styles from "./Profile.module.css";

export type ProfileSection = { id: string; label: string };

/** A2 · The page frame: header, the in-page section nav (≥1024px) and the stacked sections. */
export function ProfileFrame({ title, meta, sections, children }: { title: string; meta: ReactNode; sections: ProfileSection[]; children: ReactNode }) {
  const router = useRouter();
  const [active, setActive] = useState(sections[0].id);
  const [dirtyIds, setDirtyIds] = useState<string[]>([]);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const markDirty = useCallback((id: string, dirty: boolean) => setDirtyIds((now) => (dirty ? (now.includes(id) ? now : [...now, id]) : now.filter((x) => x !== id))), []);
  const unsaved = sections.filter((s) => dirtyIds.includes(s.id)).map((s) => s.label);
  const unsavedList = new Intl.ListFormat("en", { type: "conjunction" }).format(unsaved);
  const anyDirty = unsaved.length > 0;

  // Mark the section being read: the last one whose top has passed the sticky header, or the last
  // one once the page can't scroll further (a short final section never reaches the top).
  useEffect(() => {
    function track() {
      // Only a page that can scroll has an "end"; one that fits on screen starts at its first section.
      const scrollable = document.documentElement.scrollHeight > window.innerHeight + 4;
      const atEnd = scrollable && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      let current = sections[0].id;
      for (const s of sections) {
        const top = document.getElementById(s.id)?.getBoundingClientRect().top;
        if (top !== undefined && top <= 120) current = s.id;
      }
      setActive(atEnd ? sections[sections.length - 1].id : current);
    }
    track();
    window.addEventListener("scroll", track, { passive: true });
    return () => window.removeEventListener("scroll", track);
  }, [sections]);

  // Ask before the tab is closed or reloaded, or an in-app link is followed, while a section has edits.
  useEffect(() => {
    if (!anyDirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ""; // older Chrome and Safari only prompt when this is set
    };
    // Next.js page changes don't fire beforeunload. Capturing on document runs before React's root
    // listener, so stopping the click here keeps <Link> from navigating until the dialog says so.
    const guardLinks = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // new tab: nothing is lost
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.target === "_blank") return;
      const to = new URL(link.href, location.href);
      if (to.origin !== location.origin || to.pathname === location.pathname) return; // section links and other sites
      e.preventDefault();
      e.stopPropagation();
      setLeaveTo(to.pathname + to.search + to.hash);
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardLinks, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardLinks, true);
    };
  }, [anyDirty]);

  const header = (
    <PageHeader
      density="compact"
      title={title}
      meta={
        <>
          {meta}
          {unsaved.length > 1 ? <span className={styles.unsavedNote}>{unsavedList} have unsaved changes. Each section saves on its own.</span> : null}
        </>
      }
    />
  );

  return (
    <DirtyContext.Provider value={markDirty}>
      <SettingsLayout header={header} sections={sections.map((s) => ({ ...s, href: `#${s.id}`, unsaved: dirtyIds.includes(s.id) }))} activeId={active}>
        {children}
      </SettingsLayout>
      <ConfirmDialog
        open={leaveTo !== null}
        onCancel={() => setLeaveTo(null)}
        onConfirm={() => {
          setLeaveTo(null);
          if (leaveTo) router.push(leaveTo);
        }}
        title="Leave without saving?"
        body={`${unsavedList} ${unsaved.length > 1 ? "have" : "has"} changes that aren't saved. They'll be lost if you leave this page.`}
        tone="destructive"
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
      />
    </DirtyContext.Provider>
  );
}

const DirtyContext = createContext<(id: string, dirty: boolean) => void>(() => {});

/** Tells the frame whether a section has unsaved edits: it marks the nav and asks before leaving. */
export function useLeaveWarning(sectionId: string, dirty: boolean) {
  const markDirty = useContext(DirtyContext);
  useEffect(() => {
    markDirty(sectionId, dirty);
    return () => markDirty(sectionId, false);
  }, [markDirty, sectionId, dirty]);
}

/**
 * Returns a function that puts focus on the first invalid field of a section. The focus happens in
 * an effect, after the render that shows the errors and re-enables the fields a save disabled.
 */
export function useFocusFirstInvalid(sectionId: string) {
  const [request, setRequest] = useState(0);
  useEffect(() => {
    if (request) document.getElementById(sectionId)?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [request, sectionId]);
  return () => setRequest((n) => n + 1);
}

/** Discard + Save for one section. Both stay disabled until something changes. */
export function SectionButtons({ dirty, saving, onDiscard }: { dirty: boolean; saving: boolean; onDiscard: () => void }) {
  return (
    <>
      <Button variant="ghost" onClick={onDiscard} disabled={!dirty || saving}>
        Discard
      </Button>
      <Button type="submit" variant="primary" loading={saving} loadingLabel="Saving…" disabled={!dirty}>
        Save
      </Button>
    </>
  );
}

export type Problem = { title: string; message: string };

export const isForbidden = (err: unknown) => err instanceof ApiError && err.status === 403;

/**
 * A failed save that isn't about one field. 403 is left to the caller (the page shows no access).
 * 404: the provider was deactivated. Anything else, a lost connection included, keeps the edits.
 */
export function saveProblem(err: unknown, provider: "airline" | "hotel"): Problem {
  if (err instanceof ApiError && err.status === 404) {
    return {
      title: `Your ${provider} is deactivated`,
      message: "Its profile can't be changed while it's deactivated. Contact an administrator if this is a mistake.",
    };
  }
  const message = err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
  return { title: "Not saved", message: `${message} Your changes are still here.` };
}

/** The first message per key of a 400's details. */
export function fieldDetails(err: unknown): Record<string, string> {
  const details = err instanceof ApiError && err.status === 400 ? err.details : undefined;
  if (!details || typeof details !== "object" || Array.isArray(details)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(details)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") out[key] = first;
  }
  return out;
}

/** The error for an image upload that the backend refused (GEN-08), in this page's words, or undefined. */
export function imageError(err: unknown, field: string, max: number): string | undefined {
  if (!(err instanceof ApiError)) return undefined;
  if (err.code === "FILE_TOO_LARGE" || err.status === 413) return "An image is larger than 5 MB. Choose a smaller one.";
  if (err.code === "IMAGE_LIMIT_REACHED") return `Keep at most ${max} ${max === 1 ? "image" : "images"} in total.`;
  if (fieldDetails(err)[field]) return "Some images couldn't be used. Choose JPG or PNG images, 5 MB each.";
  return undefined;
}
