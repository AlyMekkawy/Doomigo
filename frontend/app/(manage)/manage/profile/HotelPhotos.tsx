"use client";

import { useState, type FormEvent } from "react";
import { SettingsSection } from "@/src/components/layouts";
import { Alert, Badge, Button, ImageUploader, PhotoActions, openPhotoMenu, useToast } from "@/src/components/ui";
import { api, ApiError } from "@/src/lib/api";
import { moveItem } from "@/src/lib/move";
import type { HotelImage } from "./HotelProfile";
import { MAX_HOTEL_PHOTOS, plural } from "./profile-form";
import { SectionButtons, imageError, isForbidden, saveProblem, useLeaveWarning, type Problem } from "./ProfileParts";
import styles from "./Profile.module.css";

const SECTION_ID = "photos";

/**
 * HTL-01, GEN-08 · The hotel's photos: mark current ones for removal and add new ones, saved
 * together in one multipart PATCH (photos + removePhotoIds + photoOrder). The first photo is the
 * cover search shows; each photo's "…" menu (or a right-click) makes it the cover or moves it.
 */
export function HotelPhotos({ hotelId, hotelName, initial, onForbidden }: { hotelId: string; hotelName: string; initial: HotelImage[]; onForbidden: () => void }) {
  const { toast } = useToast();
  const [images, setImages] = useState(initial);
  // The order shown, as photo ids: saved with the rest, so moving is undone by Discard like a removal.
  const [order, setOrder] = useState(() => initial.map((img) => img.id));
  const [removing, setRemoving] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);

  const shown = order.map((id) => images.find((img) => img.id === id)).filter((img) => img !== undefined);
  const kept = shown.filter((img) => !removing.includes(img.id));
  const reordered = kept.map((img) => img.id).join() !== images.filter((img) => !removing.includes(img.id)).map((img) => img.id).join();
  const room = Math.max(0, MAX_HOTEL_PHOTOS - kept.length);
  const over = kept.length + files.length - MAX_HOTEL_PHOTOS;
  const dirty = removing.length > 0 || files.length > 0 || reordered;
  useLeaveWarning(SECTION_ID, dirty);

  function reset() {
    setError(undefined);
    setProblem(null);
  }

  function toggle(id: string) {
    setRemoving((r) => (r.includes(id) ? r.filter((x) => x !== id) : [...r, id]));
    reset();
  }

  function move(from: number, to: number) {
    setOrder((o) => moveItem(o, from, to));
    reset();
  }

  function discard() {
    setOrder(images.map((img) => img.id));
    setRemoving([]);
    setFiles([]);
    reset();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving || !dirty) return;
    reset();
    if (over > 0) return setError(`A hotel can have at most ${MAX_HOTEL_PHOTOS} photos. Remove ${plural(over, "photo")} or keep fewer new ones.`);
    setSaving(true);
    // The uploader stays usable during the upload: only what was sent is cleared afterwards.
    const sent = files;
    const body = new FormData();
    for (const file of files) body.append("photos", file);
    for (const id of removing) body.append("removePhotoIds", id);
    if (reordered) for (const img of kept) body.append("photoOrder", img.id);
    try {
      const res = await api<{ images: HotelImage[] }>(`/hotels/${hotelId}`, { method: "PATCH", body });
      setImages(res.images);
      setOrder(res.images.map((img) => img.id));
      setRemoving([]);
      setFiles((now) => now.filter((f) => !sent.includes(f)));
      const parts = [files.length ? `${plural(files.length, "photo")} added` : "", removing.length ? `${plural(removing.length, "photo")} removed` : "", reordered ? "order changed" : ""].filter(Boolean);
      toast({ tone: "success", title: "Photos saved", description: parts.join(", ").replace(/^./, (c) => c.toUpperCase()) + "." });
    } catch (err) {
      if (isForbidden(err)) return onForbidden();
      const message = imageError(err, "photos", MAX_HOTEL_PHOTOS);
      if (message) setError(message);
      else if (err instanceof ApiError && err.code === "HOTEL_PHOTOS_CHANGED") {
        setProblem({ title: "Not saved", message: "The photos were changed somewhere else at the same time. Reload the page to see them, then make your changes again." });
      } else if (err instanceof ApiError && err.status === 400 && err.details && typeof err.details === "object" && "removePhotoIds" in err.details) {
        setProblem({ title: "Not saved", message: "A photo you removed is already gone. Reload the page to see the current photos." });
      } else setProblem(saveProblem(err, "hotel"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        id={SECTION_ID}
        title="Photos"
        description={`Up to ${MAX_HOTEL_PHOTOS} photos. The first is the cover shown in search results: use … on a photo, or right-click it, to make it the cover or move it. New photos go after the current ones.`}
        dirty={dirty}
        footer={<SectionButtons dirty={dirty} saving={saving} onDiscard={discard} />}
      >
        {shown.length ? (
          <ul className={styles.photos} aria-label="Current photos">
            {shown.map((img, i) => {
              const marked = removing.includes(img.id);
              const cover = kept[0]?.id === img.id;
              return (
                <li key={img.id} className={styles.photo} data-removing={marked || undefined} onContextMenu={openPhotoMenu}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded file served by the backend, shown as is */}
                  <img src={img.url} alt={`${hotelName}, photo ${i + 1}`} />
                  <div className={styles.photoBar}>
                    {marked ? <Badge tone="danger">Will be removed</Badge> : cover ? <Badge tone="info">Cover</Badge> : <span />}
                    {marked ? (
                      <Button size="sm" variant="secondary" iconStart="undo" aria-label={`Keep photo ${i + 1}`} onClick={() => toggle(img.id)} disabled={saving}>
                        Keep
                      </Button>
                    ) : (
                      <PhotoActions label={`photo ${i + 1}`} index={i} count={shown.length} onMove={(to) => move(i, to)} onRemove={() => toggle(img.id)} disabled={saving} />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={styles.muted}>No photos yet. Hotels with photos stand out in search results.</p>
        )}

        {room > 0 || files.length ? (
          <ImageUploader
            label="Add photos"
            help={room ? `JPG or PNG, up to 5 MB each. Room for ${plural(room, "more photo")}.` : "Remove a photo above to make room for more."}
            value={files}
            onChange={(next) => {
              setFiles(next);
              reset();
            }}
            max={Math.max(room, files.length)}
            error={error}
          />
        ) : (
          <p className={styles.muted}>Your hotel has {MAX_HOTEL_PHOTOS} photos, the most it can have. Remove one to add another.</p>
        )}
        {error && room === 0 && !files.length ? (
          <Alert tone="danger" title="Not saved">
            {error}
          </Alert>
        ) : null}

        {problem ? (
          <Alert tone="danger" title={problem.title}>
            {problem.message}
          </Alert>
        ) : null}
      </SettingsSection>
    </form>
  );
}
