"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { SettingsSection } from "@/src/components/layouts";
import {
  Alert,
  Badge,
  Button,
  CurrencySelect,
  PhoneNumberField,
  TextField,
  useToast,
} from "@/src/components/ui";
import { ROLE_LABEL } from "@/src/config/navigation";
import { api } from "@/src/lib/api";
import { focusFirstError } from "@/src/lib/auth";
import { createUpdateStaffProfileUseCase } from "../application/staff-settings.use-cases";
import {
  createProfileDraft,
  isProfileDirty,
  MAX_STAFF_NAME_LENGTH,
  validateProfileDraft,
  type ProfileFormDraft,
  type ProfileFormErrors,
  type ProfileFormField,
} from "../domain/staff-settings.rules";
import type { StaffProfile } from "../domain/staff-settings.types";
import {
  SETTINGS_SIGN_IN_AGAIN,
  settingsErrorMessage,
  UnauthorizedSettingsError,
  ValidationSettingsError,
} from "../infrastructure/staff-settings.errors";
import { createStaffProfileWriteHttpGateway } from "../infrastructure/staff-settings.http-gateway";
import styles from "./staff-settings-view.module.css";

export type ProfileSettingsSectionProps = {
  initialProfile: StaffProfile;
};

/** ACC-09 · Staff own-profile form (name, E.164 phone, display currency). */
export function ProfileSettingsSection({
  initialProfile,
}: ProfileSettingsSectionProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [savedProfile, setSavedProfile] =
    useState<StaffProfile>(initialProfile);
  const [draft, setDraft] = useState<ProfileFormDraft>(() =>
    createProfileDraft(initialProfile),
  );
  const [errors, setErrors] = useState<ProfileFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const updateProfile = useMemo(
    () =>
      createUpdateStaffProfileUseCase(createStaffProfileWriteHttpGateway(api)),
    [],
  );

  const dirty = isProfileDirty(savedProfile, draft);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const checkField = (field: ProfileFormField, nextDraft = draft) => {
    const res = validateProfileDraft(nextDraft, savedProfile);
    setErrors((prev) => ({ ...prev, [field]: res.errors[field] }));
  };

  const updateField = (field: ProfileFormField, value: string) => {
    const next = { ...draft, [field]: value };
    setDraft(next);
    if (errors[field]) checkField(field, next);
  };

  const discard = () => {
    setDraft(createProfileDraft(savedProfile));
    setErrors({});
    setFormError(null);
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setFormError(null);

    const res = validateProfileDraft(draft, savedProfile);
    setErrors(res.errors);
    if (Object.values(res.errors).some(Boolean)) {
      focusFirstError(form);
      return;
    }
    if (!res.patch) return;

    setBusy(true);
    try {
      const outcome = await updateProfile(savedProfile, draft);
      setSavedProfile(outcome.profile);
      setDraft(createProfileDraft(outcome.profile));
      toast({ title: "Profile updated", tone: "success" });
      router.refresh();
    } catch (err) {
      // api() only redirects on SESSION_EXPIRED; any other 401 also means signed out, so every retry would fail.
      if (err instanceof UnauthorizedSettingsError) {
        router.replace(SETTINGS_SIGN_IN_AGAIN);
        return;
      }
      if (err instanceof ValidationSettingsError) {
        setErrors({
          name: err.fieldErrors.name,
          phone: err.fieldErrors.phone,
          displayCurrency: err.fieldErrors.displayCurrency,
        });
        focusFirstError(form);
      }
      setFormError(settingsErrorMessage(err, "We couldn't save your profile. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        id="profile"
        title="Profile"
        description="Update your display name, contact phone, and preferred display currency."
        dirty={dirty}
        footer={
          <>
            <Button variant="ghost" disabled={!dirty || busy} onClick={discard}>
              Discard
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!dirty}
              loading={busy}
              loadingLabel="Saving…"
            >
              Save profile
            </Button>
          </>
        }
      >
        {formError ? (
          <Alert tone="danger" title="Couldn't update profile">
            {formError}
          </Alert>
        ) : null}

        <dl className={styles.accountMeta}>
          <div className={styles.metaItem}>
            <dt>Email</dt>
            <dd>{savedProfile.email}</dd>
          </div>
          <div className={styles.metaItem}>
            <dt>Role</dt>
            <dd>
              <Badge tone="info">{ROLE_LABEL[savedProfile.role]}</Badge>
            </dd>
          </div>
        </dl>

        <div className={styles.formBody}>
          <div className={styles.fullRow}>
            <TextField
              label="Full name"
              name="name"
              autoComplete="name"
              maxLength={MAX_STAFF_NAME_LENGTH}
              value={draft.name}
              error={errors.name}
              onBlur={() => dirty && checkField("name")}
              onChange={(e) => updateField("name", e.target.value)}
            />
          </div>
          <div className={styles.fullRow}>
            <PhoneNumberField
              label="Phone number"
              optional={!savedProfile.phone}
              help="Pick your country code and enter your number."
              value={draft.phone}
              error={errors.phone}
              onBlur={() => dirty && checkField("phone")}
              onChange={(e164) => updateField("phone", e164)}
            />
          </div>
          <CurrencySelect
            label="Display currency"
            name="displayCurrency"
            optional={!savedProfile.displayCurrency}
            value={draft.displayCurrency}
            error={errors.displayCurrency}
            onBlur={() => dirty && checkField("displayCurrency")}
            onChange={(e) => updateField("displayCurrency", e.target.value)}
          />
        </div>
      </SettingsSection>
    </form>
  );
}
