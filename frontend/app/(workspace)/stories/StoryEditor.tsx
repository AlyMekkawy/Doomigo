"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { WorkspaceShell } from "@/src/components/shells";
import {
  Alert, Badge, Button, ButtonLink, ConfirmDialog, IconButton, ImageUploader, MenuList, PhotoActions, Popover, Select, TextArea, TextField, openPhotoMenu, useToast,
} from "@/src/components/ui";
import { ApiError, api, fieldErrors } from "@/src/lib/api";
import { moveItem } from "@/src/lib/move";
import { storyChanged } from "@/src/lib/revalidate";
import styles from "./editor.module.css";

// GET /api/posts/mine/:id and the write routes return this (blog.service.ts BlogPostView).
export type StoryImage = { id: string; url: string; mimeType: string; sizeBytes: number; uploadedAt: string };
export type EditablePost = {
  id: string;
  title: string;
  body: string;
  status: "DRAFT" | "PUBLISHED";
  publishedAt: string | null;
  tags: string[];
  images: StoryImage[];
  isHidden: boolean;
  itineraryId: string | null;
};
type ItinerarySummary = { id: string; title: string; visibility: "PUBLIC" | "PRIVATE" };

// Limits mirrored from the backend (business.constants.ts, BLG-08, GEN-08).
const MAX_TITLE = 200;
const MAX_BODY = 50_000;
const MAX_TAGS = 5;
const MAX_TAG_LENGTH = 30;
const MAX_IMAGES = 5;

// The editable text, kept in this tab (sessionStorage) so a reload never loses it. Images can't be
// stored there, so chosen files are only kept until the page closes. sign-out clears "doomigo:" keys.
type Fields = { title: string; body: string; tags: string[]; itineraryId: string | null };
const draftKey = (userId: string, postId?: string) => `doomigo:story-draft:${userId}:${postId ?? "new"}`;

function readDraft(key: string): Fields | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<Fields>;
    if (typeof d.title !== "string" || typeof d.body !== "string" || !Array.isArray(d.tags)) return null;
    return { title: d.title, body: d.body, tags: d.tags.filter((t): t is string => typeof t === "string"), itineraryId: typeof d.itineraryId === "string" ? d.itineraryId : null };
  } catch {
    return null;
  }
}

function writeDraft(key: string, fields: Fields | null) {
  try {
    if (fields) sessionStorage.setItem(key, JSON.stringify(fields));
    else sessionStorage.removeItem(key);
  } catch {
    // Storage full or blocked: the editor still works, the tab copy just isn't kept.
  }
}

const sameFields = (a: Fields, b: Fields) =>
  a.title === b.title && a.body === b.body && a.itineraryId === b.itineraryId && a.tags.join("\n") === b.tags.join("\n");

const fieldsOf = (post?: EditablePost): Fields =>
  post ? { title: post.title, body: post.body, tags: post.tags, itineraryId: post.itineraryId } : { title: "", body: "", tags: [], itineraryId: null };

function problem(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.code === "NETWORK_ERROR") return err.message;
  return fallback;
}

/** W-02 · Story editor (BLG-01, BLG-04, BLG-08, BLG-10, BLG-13). `post` is absent on /stories/new. */
export function StoryEditor({ userId, post: initialPost }: { userId: string; post?: EditablePost }) {
  const router = useRouter();
  const { toast } = useToast();
  const [post, setPost] = useState(initialPost);
  // Follows the story once it exists, so a reload after a half-failed first save restores it as that story, not a new one.
  const key = draftKey(userId, post?.id);
  const baseline = fieldsOf(post);
  // Rendered in the browser only (EditorLoader), so the tab's copy can be read on the first render.
  const [restored] = useState(() => {
    const draft = readDraft(key);
    return draft && !sameFields(draft, fieldsOf(initialPost)) ? draft : null;
  });
  const [fields, setFields] = useState<Fields>(restored ?? fieldsOf(initialPost));
  const [showRestored, setShowRestored] = useState(Boolean(restored));
  const [newImages, setNewImages] = useState<File[]>([]);
  const [removedImageIds, setRemovedImageIds] = useState<string[]>([]);
  // BLG-10: the order the author chose (image ids); the first image is the story's thumbnail.
  const [imageOrder, setImageOrder] = useState<string[] | null>(null);
  const [errors, setErrors] = useState<Partial<Record<"title" | "body" | "tags", string>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"DRAFT" | "PUBLISHED" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const leaving = useRef(false);
  const canvas = useRef<HTMLDivElement>(null);
  // 09-components: on a failed save, focus moves to the first field that needs attention.
  const focusFirstError = () =>
    requestAnimationFrame(() => canvas.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());

  const savedKept = (post?.images ?? []).filter((img) => !removedImageIds.includes(img.id));
  const keptImages = imageOrder ? imageOrder.map((id) => savedKept.find((img) => img.id === id)).filter((img) => img !== undefined) : savedKept;
  const reordered = keptImages.map((img) => img.id).join() !== savedKept.map((img) => img.id).join();
  const dirty = !sameFields(fields, baseline) || newImages.length > 0 || removedImageIds.length > 0 || reordered;
  const published = post?.status === "PUBLISHED";

  // Leaving with unsaved work asks first (the text survives a reload, chosen images don't).
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!leaving.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const update = (patch: Partial<Fields>) => {
    const next = { ...fields, ...patch };
    setFields(next);
    writeDraft(key, sameFields(next, baseline) ? null : next);
    const cleared = Object.keys(patch).filter((k) => k in errors);
    if (cleared.length) setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !cleared.includes(k))));
  };

  const discardRestored = () => {
    writeDraft(key, null);
    setFields(baseline);
    setShowRestored(false);
  };

  const validate = (): boolean => {
    const next: typeof errors = {};
    if (!fields.title.trim()) next.title = "Give your story a title.";
    if (!fields.body.trim()) next.body = "Write your story before saving it.";
    setErrors(next);
    if (Object.keys(next).length) focusFirstError();
    return Object.keys(next).length === 0;
  };

  /**
   * Saves in a safe order: the text first (a new story is created as a draft), then image removals
   * and uploads, then the itinerary link, and only then the status. So a story is never published
   * half-finished, and a failure part-way keeps everything already saved.
   */
  const save = async (target: "DRAFT" | "PUBLISHED") => {
    setSaveError(null);
    if (!validate()) return;
    setBusy(target);
    let current = post;
    const sent = fields; // what this save sends; anything typed while it runs is kept
    let step: "post" | "itinerary" = "post";
    const failedImages: string[] = [];
    try {
      const text = { title: fields.title.trim(), body: fields.body.trim(), tags: fields.tags };
      if (!current) {
        current = await api<EditablePost>("/posts", { body: { ...text, status: "DRAFT" } });
        // It exists now: if a later step fails, a reload or retry must edit it, never post a second copy.
        writeDraft(draftKey(userId), null);
        writeDraft(draftKey(userId, current.id), sent);
        window.history.replaceState(null, "", `/stories/${current.id}/edit`);
      } else if (!sameFields({ ...fields, itineraryId: current.itineraryId }, fieldsOf(current))) {
        current = await api<EditablePost>(`/posts/${current.id}`, { method: "PATCH", body: text });
      }
      const id = current.id;
      setPost(current);

      for (const imageId of removedImageIds) {
        current = await api<EditablePost>(`/posts/${id}/images/${imageId}`, { method: "DELETE" }).catch((err: unknown) => {
          if (err instanceof ApiError && err.status === 404) return current!; // already gone
          throw err;
        });
      }
      setRemovedImageIds([]);
      const remaining: File[] = [];
      for (const file of newImages) {
        const form = new FormData();
        form.append("file", file);
        try {
          current = await api<EditablePost>(`/posts/${id}/images`, { body: form });
        } catch {
          failedImages.push(file.name);
          remaining.push(file);
        }
      }
      setNewImages(remaining);
      // New images arrive last; the chosen order goes first, then anything not in it.
      if (imageOrder) {
        const ids = current.images.map((img) => img.id);
        const wanted = [...imageOrder.filter((imgId) => ids.includes(imgId)), ...ids.filter((imgId) => !imageOrder.includes(imgId))];
        if (wanted.join() !== ids.join()) current = await api<EditablePost>(`/posts/${id}/images/order`, { method: "PATCH", body: { imageIds: wanted } });
      }
      setImageOrder(null);

      if (fields.itineraryId !== current.itineraryId) {
        step = "itinerary";
        current = await api<EditablePost>(`/posts/${id}/itinerary`, { method: "PATCH", body: { itineraryId: fields.itineraryId } });
      }
      const status = failedImages.length && target === "PUBLISHED" && !published ? "DRAFT" : target;
      if (status !== current.status) {
        step = "post";
        current = await api<EditablePost>(`/posts/${id}`, { method: "PATCH", body: { status } });
      }
      setPost(current);
      // Rebuild the story's cached public page (C-09, ISR) before going there; its timer covers a failure.
      await storyChanged(id).catch(() => {});
      const saved = fieldsOf(current);
      setFields((now) => {
        if (!sameFields(now, sent)) return now; // edited during the save: keep it, and its tab copy
        writeDraft(draftKey(userId, id), null);
        return saved;
      });
      setShowRestored(false);

      if (failedImages.length) {
        toast({
          title: failedImages.length === 1 ? `${failedImages[0]} didn't upload` : `${failedImages.length} images didn't upload`,
          description: target === "PUBLISHED" && !published
            ? "We saved your story as a draft instead. Add the images again, then publish."
            : "Everything else was saved. Add the images again and save.",
          tone: "warning",
        });
      }
      // The toast lives in the root layout, so it survives the redirect to the story page.
      if (!failedImages.length) {
        const live = current.status === "PUBLISHED";
        toast({ title: live ? (published ? "Story updated" : "Your story is live") : published ? "Story moved to drafts" : "Draft saved", tone: "success" });
      }
      leaving.current = true;
      if (!initialPost) {
        router.replace(current.status === "PUBLISHED" ? `/stories/${current.id}` : `/stories/${current.id}/edit`);
      } else if (current.status === "PUBLISHED" && !published) {
        router.push(`/stories/${current.id}`);
      } else {
        leaving.current = false;
      }
    } catch (err) {
      if (current) {
        setPost(current);
        void storyChanged(current.id).catch(() => {}); // part of the save may have reached the public page
      }
      const byField = fieldErrors(err);
      const known = Object.fromEntries(Object.entries(byField).filter(([k]) => k === "title" || k === "body" || k === "tags"));
      if (Object.keys(known).length) {
        setErrors(known);
        focusFirstError();
      }
      setSaveError(
        err instanceof ApiError && err.status === 404 && step === "itinerary"
          ? "That itinerary no longer exists. Choose another one, or remove the link, and save again."
          : err instanceof ApiError && err.status === 404 && post
            ? "This story no longer exists. It may have been deleted in another tab."
            : Object.keys(known).length
            ? "Some fields need attention before saving."
            : problem(err, current && !initialPost ? "Your story was saved as a draft, but not everything went through. Please try again." : "We couldn't save your story. Please try again."),
      );
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!post) return;
    setDeleteError(null);
    try {
      await api(`/posts/${post.id}`, { method: "DELETE" });
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) {
        setDeleteError(problem(err, "We couldn't delete your story. Please try again."));
        return;
      }
    }
    writeDraft(key, null);
    await storyChanged(post.id).catch(() => {});
    leaving.current = true;
    toast({ title: "Story deleted", tone: "success" });
    router.replace("/stories/mine");
  };

  const saving = busy !== null;
  const primaryLabel = published ? "Update story" : "Publish";
  const primary = (
    <Button variant="primary" onClick={() => save("PUBLISHED")} loading={busy === "PUBLISHED"} loadingLabel={published ? "Updating…" : "Publishing…"} disabled={saving && busy !== "PUBLISHED"}>
      {primaryLabel}
    </Button>
  );
  const secondary = published ? null : (
    <Button onClick={() => save("DRAFT")} loading={busy === "DRAFT"} loadingLabel="Saving…" disabled={saving && busy !== "DRAFT"}>Save draft</Button>
  );

  return (
    <WorkspaceShell
      kind="Story"
      title={fields.title.trim() || "Untitled story"}
      backHref="/stories/mine"
      backLabel="My stories"
      saveStatus={saving ? "saving" : dirty || !post ? "unsaved" : "saved"}
      // Only the text is copied to the tab (sessionStorage); chosen or removed images are not.
      savedAgo={dirty && !newImages.length && !removedImageIds.length ? "text kept in this tab" : undefined}
      actions={
        <>
          {post ? <Badge tone={published ? "success" : "neutral"} icon={published ? "eye" : "pen"}>{published ? "Published" : "Draft"}</Badge> : null}
          {secondary}
          {primary}
          {post ? (
            <Popover
              label="Story options"
              width={240}
              trigger={(props) => <IconButton icon="more" label="Story options" {...props} />}
            >
              {(close) => (
                <MenuList>
                  {published ? <li><Link href={`/stories/${post.id}`}>View story</Link></li> : null}
                  {published ? <li><button type="button" onClick={() => { close(); void save("DRAFT"); }} disabled={saving}>Move to drafts</button></li> : null}
                  <li><button type="button" className={styles.danger} onClick={() => { close(); setConfirmDelete(true); }}>Delete story</button></li>
                </MenuList>
              )}
            </Popover>
          ) : null}
        </>
      }
      mobileActions={<>{secondary}{primary}</>}
      contextLabel="Details"
      context={
        <div className={styles.context}>
          <TagInput tags={fields.tags} onChange={(tags) => update({ tags })} error={errors.tags} />

          <div className={styles.group}>
            {keptImages.length ? <span className={styles.label}>Images on this story</span> : null}
            {keptImages.length ? (
              <ul className={styles.images} aria-label="Images on this story">
                {keptImages.map((img, i) => (
                  <li key={img.id} onContextMenu={openPhotoMenu}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- backend upload through the /uploads rewrite */}
                    <img src={img.url} alt={`Image ${i + 1} on this story`} />
                    {i === 0 && keptImages.length > 1 ? <Badge tone="info" className={styles.thumbTag}>Thumbnail</Badge> : null}
                    <PhotoActions
                      label={`image ${i + 1}`}
                      index={i}
                      count={keptImages.length}
                      className={styles.removeImage}
                      onMove={(to) => setImageOrder(moveItem(keptImages.map((k) => k.id), i, to))}
                      onRemove={() => setRemovedImageIds((ids) => [...ids, img.id])}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
            <ImageUploader
              label={keptImages.length ? "Add images" : "Images"}
              help={`JPG or PNG, up to 5 MB each, ${MAX_IMAGES} per story. They upload when you save.`}
              value={newImages}
              onChange={setNewImages}
              max={Math.max(0, MAX_IMAGES - keptImages.length)}
            />
          </div>

          <ItineraryPicker value={fields.itineraryId} onChange={(itineraryId) => update({ itineraryId })} />

          {post ? (
            <div className={styles.group}>
              <Button variant="ghost" iconStart="close" className={styles.danger} onClick={() => setConfirmDelete(true)}>Delete story</Button>
            </div>
          ) : null}
        </div>
      }
    >
      <div ref={canvas} className={styles.canvas}>
        {post?.isHidden ? (
          <Alert tone="warning" title="A moderator hid this story">Only you and Doomigo staff can see it. You can still edit or delete it.</Alert>
        ) : null}
        {showRestored ? (
          <Alert tone="info" title="We kept your unsaved changes" action={<Button variant="ghost" onClick={discardRestored}>Discard them</Button>}>
            They were saved in this tab before it reloaded. Images you had chosen need to be added again.
          </Alert>
        ) : null}
        {saveError ? <Alert tone="danger" title={saveError} /> : null}

        <TextField
          label="Title"
          value={fields.title}
          onChange={(e) => update({ title: e.target.value })}
          maxLength={MAX_TITLE}
          error={errors.title}
          help={`${(MAX_TITLE - fields.title.length).toLocaleString("en")} characters left`}
          className={styles.title}
          autoFocus={!initialPost}
        />
        <TextArea
          label="Your story"
          value={fields.body}
          onChange={(e) => update({ body: e.target.value })}
          maxLength={MAX_BODY}
          rows={18}
          error={errors.body}
          help="Leave a blank line between paragraphs."
          className={styles.body}
        />
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={remove}
        tone="destructive"
        title="Delete this story?"
        body="It's removed for everyone, together with its comments, likes and images. You can't undo this."
        confirmLabel="Delete story"
        busyLabel="Deleting…"
        error={deleteError}
      />
    </WorkspaceShell>
  );
}

/** BLG-08: up to 5 tags of at most 30 characters, stored trimmed and lowercased like the backend does. */
function TagInput({ tags, onChange, error }: { tags: string[]; onChange: (tags: string[]) => void; error?: string }) {
  const [draft, setDraft] = useState("");
  const [problemText, setProblemText] = useState<string | null>(null);
  const full = tags.length >= MAX_TAGS;

  const add = () => {
    const tag = draft.trim().toLowerCase();
    if (!tag) return;
    if (tag.length > MAX_TAG_LENGTH) return setProblemText(`Keep each tag to ${MAX_TAG_LENGTH} characters.`);
    if (tags.includes(tag)) return setProblemText(`"${tag}" is already added.`);
    if (full) return setProblemText(`A story can have up to ${MAX_TAGS} tags.`);
    onChange([...tags, tag]);
    setDraft("");
    setProblemText(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      add();
    }
  };

  return (
    <div className={styles.group}>
      <div className={styles.tagRow}>
        <TextField
          label="Tags"
          optional
          hint={`${tags.length} of ${MAX_TAGS}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_TAG_LENGTH + 10}
          disabled={full}
          error={problemText ?? error}
          help={full ? "Remove a tag to add another." : "Press Enter to add, for example cairo or food."}
          className={styles.tagField}
        />
        <Button onClick={add} disabled={full || !draft.trim()} className={styles.tagAdd}>Add</Button>
      </div>
      {tags.length ? (
        <ul className={styles.tags} aria-label="Added tags">
          {tags.map((t) => (
            <li key={t}>
              {t}
              <button type="button" aria-label={`Remove tag ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))}>×</button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** BLG-13: link one of your own itineraries. It shows on the story only while the itinerary is public. */
function ItineraryPicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const [trips, setTrips] = useState<ItinerarySummary[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    // Every trip, 100 (the API's largest page) at a time, so older ones can be linked too.
    const all = async () => {
      const items: ItinerarySummary[] = [];
      for (let page = 1; ; page++) {
        const r = await api<{ items: ItinerarySummary[]; total: number }>("/itineraries", { query: { page, limit: 100 } });
        items.push(...r.items);
        if (r.items.length < 100 || items.length >= r.total) return items;
      }
    };
    all()
      .then((items) => live && setTrips(items))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const chosen = trips?.find((t) => t.id === value);
  const options = [
    ...(trips ?? []).map((t) => ({ value: t.id, label: t.visibility === "PUBLIC" ? t.title : `${t.title} (private)` })),
    // A linked trip that isn't in your list (someone else's public one) still shows as chosen.
    ...(value && trips && !chosen ? [{ value, label: "An itinerary linked earlier" }] : []),
  ];

  if (failed) {
    return <Alert tone="warning" title="Your itineraries didn't load">You can still save the story and link an itinerary later.</Alert>;
  }
  if (trips && trips.length === 0 && !value) {
    return (
      <div className={styles.group}>
        <span className={styles.label}>Linked itinerary <span className={styles.muted}>(optional)</span></span>
        <p className={styles.muted}>You have no itineraries yet. <ButtonLink href="/trips" variant="ghost">Start an itinerary</ButtonLink></p>
      </div>
    );
  }
  return (
    <Select
      label="Linked itinerary"
      optional
      placeholder={trips ? "No itinerary" : "Loading your itineraries…"}
      options={options}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value || null)}
      disabled={!trips}
      help={chosen?.visibility === "PRIVATE" ? "This itinerary is private, so readers won't see it until you make it public." : "Readers see it on your story while the itinerary is public."}
    />
  );
}
