"use client";

import { useEffect, useState, type ReactNode } from "react";
import { PageHeader, SettingsLayout } from "@/src/components/layouts";
import { Button } from "@/src/components/ui";
import { ApiError } from "@/src/lib/api";

export type ProfileSection = { id: string; label: string };

/** A2 · The page frame: header, the in-page section nav (≥1024px) and the stacked sections. */
export function ProfileFrame({ title, meta, sections, children }: { title: string; meta: ReactNode; sections: ProfileSection[]; children: ReactNode }) {
  const [active, setActive] = useState(sections[0].id);

  // Mark the section being read: the last one whose top has passed the sticky header, or the last
  // one once the page can't scroll further (a short final section never reaches the top).
  useEffect(() => {
    function track() {
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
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

  return (
    <SettingsLayout header={<PageHeader density="compact" title={title} meta={meta} />} sections={sections.map((s) => ({ ...s, href: `#${s.id}` }))} activeId={active}>
      {children}
    </SettingsLayout>
  );
}

/** Warns before the tab is closed or reloaded while a section has unsaved edits. */
export function useLeaveWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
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
