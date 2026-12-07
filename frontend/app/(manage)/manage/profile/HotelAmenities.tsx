"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { SettingsSection } from "@/src/components/layouts";
import { Alert, Button, IconButton, TextField, useToast } from "@/src/components/ui";
import { api } from "@/src/lib/api";
import { SUGGESTED_AMENITIES, addAmenity, amenityLabel, normalizeAmenity, sameList } from "./profile-form";
import { SectionButtons, isForbidden, saveProblem, useLeaveWarning, type Problem } from "./ProfileParts";
import styles from "./Profile.module.css";

const SECTION_ID = "amenities";
const INPUT_ID = "amenity-input";
// By position: names can be in any script, and two names can differ only in punctuation.
const removeId = (index: number) => `amenity-remove-${index}`;

/** HTL-01 · The amenity list. A save replaces the whole list; an empty list clears it. */
export function HotelAmenities({ hotelId, initial, onForbidden }: { hotelId: string; initial: string[]; onForbidden: () => void }) {
  const { toast } = useToast();
  const [saved, setSaved] = useState(initial);
  const [list, setList] = useState(initial);
  const [text, setText] = useState("");
  const [note, setNote] = useState<string>();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);

  // Text typed but not yet added counts: Save adds it.
  const toSave = addAmenity(list, text);
  const dirty = !sameList(toSave, saved);
  useLeaveWarning(SECTION_ID, dirty);
  const suggestions = SUGGESTED_AMENITIES.filter((a) => !list.includes(a));

  function change(next: string[]) {
    setList(next);
    setProblem(null);
  }

  function addTyped() {
    const amenity = normalizeAmenity(text);
    if (!amenity) return setNote("Type an amenity first, like rooftop terrace.");
    setNote(list.includes(amenity) ? `${amenityLabel(amenity)} is already on the list.` : undefined);
    change(addAmenity(list, amenity));
    setText("");
  }

  // Enter in the text field adds the amenity instead of saving the section.
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    addTyped();
  }

  function remove(index: number) {
    const next = list.filter((_, i) => i !== index);
    change(next);
    // Keep focus in the list: the chip that took this place, else the one before, else the text field.
    const target = index < next.length ? index : next.length - 1;
    requestAnimationFrame(() => document.getElementById(target >= 0 ? removeId(target) : INPUT_ID)?.focus());
  }

  function discard() {
    setList(saved);
    setText("");
    setNote(undefined);
    setProblem(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setProblem(null);
    setSaving(true);
    try {
      const res = await api<{ amenities: string[] }>(`/hotels/${hotelId}`, { method: "PATCH", body: { amenities: toSave } });
      setSaved(res.amenities);
      setList(res.amenities);
      setText("");
      setNote(undefined);
      toast({ tone: "success", title: "Amenities saved", description: res.amenities.length ? undefined : "Your hotel now lists no amenities." });
    } catch (err) {
      if (isForbidden(err)) return onForbidden();
      setProblem(saveProblem(err, "hotel"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        id={SECTION_ID}
        title="Amenities"
        description="What guests can use at the hotel. They're shown on your hotel page."
        dirty={dirty}
        footer={<SectionButtons dirty={dirty} saving={saving} onDiscard={discard} />}
      >
        {list.length ? (
          <ul className={styles.chips} aria-label="Amenities on your hotel page">
            {list.map((amenity, i) => (
              <li key={amenity} className={styles.chip}>
                <span>{amenityLabel(amenity)}</span>
                <IconButton id={removeId(i)} icon="close" size="sm" label={`Remove ${amenity}`} onClick={() => remove(i)} disabled={saving} />
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.muted}>No amenities listed yet.</p>
        )}

        <div className={styles.addAmenity}>
          <TextField
            id={INPUT_ID}
            label="Add an amenity"
            required={false}
            autoComplete="off"
            placeholder="e.g. rooftop terrace"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setNote(undefined);
            }}
            onKeyDown={onKeyDown}
            help={note}
            disabled={saving}
          />
          <Button iconStart="plus" onClick={addTyped} disabled={saving} className={styles.addButton}>
            Add
          </Button>
        </div>

        {suggestions.length ? (
          <div className={styles.suggestions}>
            <span className={styles.currentLabel} id="amenity-suggestions">
              Common amenities
            </span>
            <ul aria-labelledby="amenity-suggestions">
              {suggestions.map((amenity) => (
                <li key={amenity}>
                  <Button size="sm" variant="ghost" iconStart="plus" onClick={() => change(addAmenity(list, amenity))} disabled={saving}>
                    {amenityLabel(amenity)}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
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
