"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { FormSection, ManagementFormLayout, NoAccess, PageHeader, type FormSectionStatus } from "@/src/components/layouts";
import {
  Alert,
  Button,
  ButtonLink,
  Combobox,
  ConfirmDialog,
  Icon,
  SegmentedControl,
  TextField,
  useToast,
} from "@/src/components/ui";
import { api, ApiError, redirectingToSignIn } from "@/src/lib/api";
import { focusFirstError, PASSWORD_HELP } from "@/src/lib/auth";
import { createCreateModeratorUseCase, ModeratorDraftInvalidError } from "../application/create-moderator.use-case";
import { createSearchProvidersUseCase } from "../application/search-providers.use-case";
import {
  emptyModeratorDraft,
  generateTemporaryPassword,
  mapModeratorError,
  MAX_NAME_LENGTH,
  MODERATOR_RULES,
  PROVIDER_LABELS,
  providerTypeFor,
} from "../domain/moderator.rules";
import type {
  CreatedModerator,
  ModeratorDraft,
  ModeratorErrors,
  ModeratorField,
  ModeratorRole,
  ProviderOption,
} from "../domain/moderator.types";
import { createModeratorsHttpGateway } from "../infrastructure/moderator.http-gateway";
import { ModeratorCreated } from "./moderator-created";
import styles from "./new-moderator-form.module.css";

const gateway = createModeratorsHttpGateway(api);
const createModerator = createCreateModeratorUseCase(gateway);
const searchProviders = createSearchProvidersUseCase(gateway);

const CANCEL_HREF = "/manage";

const FIELD_IDS: Record<ModeratorField, string> = {
  role: "moderator-role",
  provider: "moderator-provider",
  name: "moderator-name",
  email: "moderator-email",
  temporaryPassword: "moderator-password",
};
const FIELD_LABELS: Record<ModeratorField, string> = {
  role: "Role",
  provider: "Provider",
  name: "Full name",
  email: "Email",
  temporaryPassword: "Temporary password",
};

const status = (bad: boolean, done: boolean): FormSectionStatus => (bad ? "error" : done ? "complete" : "pending");

type Created = { moderator: CreatedModerator; provider: ProviderOption; temporaryPassword: string };

/** M-04 · Create a hotel or airline moderator linked to one active provider (ACC-13). */
export function NewModeratorForm() {
  const router = useRouter();
  const { toast } = useToast();
  const summaryRef = useRef<HTMLDivElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);

  const [draft, setDraft] = useState<ModeratorDraft>(() => emptyModeratorDraft());
  const [errors, setErrors] = useState<ModeratorErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  /** Where a guarded link was going, while the discard question is open. */
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  const dirty = Boolean(draft.provider || draft.name || draft.email || draft.temporaryPassword);
  const losesWork = dirty && !created;
  useEffect(() => {
    if (!losesWork) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!leaving.current && !redirectingToSignIn) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [losesWork]);

  // Any in-app link (sidebar, header, Cancel) would drop the draft with no prompt: beforeunload
  // doesn't fire for client-side navigation. Capture on document runs before Next's Link handler.
  useEffect(() => {
    if (!(busy || losesWork)) return;
    const onClick = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.hasAttribute("download")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy) setLeaveTo(url.pathname + url.search + url.hash);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [busy, losesWork]);

  const role = draft.role;
  const search = useCallback((q: string) => searchProviders(role, q), [role]);

  if (forbidden) return <NoAccess description="Only administrators can create moderator accounts." homeHref="/manage" />;

  if (created) {
    return (
      <ModeratorCreated
        created={created.moderator}
        provider={created.provider}
        temporaryPassword={created.temporaryPassword}
        onAddAnother={() => {
          setDraft(emptyModeratorDraft(created.moderator.role));
          setCreated(null);
          requestAnimationFrame(() => document.querySelector<HTMLElement>(`#${FIELD_IDS.role} input:checked`)?.focus());
        }}
      />
    );
  }

  const kind = providerTypeFor(role);
  const kindLabel = PROVIDER_LABELS[kind];

  function setField<K extends keyof ModeratorDraft>(field: K, value: ModeratorDraft[K]) {
    const next = { ...draft, [field]: value };
    setDraft(next);
    if (errors[field as ModeratorField]) setErrors((e) => ({ ...e, [field]: MODERATOR_RULES[field as ModeratorField](next) }));
  }
  const check = (field: ModeratorField) => setErrors((e) => ({ ...e, [field]: MODERATOR_RULES[field](draft) }));

  function switchRole(next: ModeratorRole) {
    // A hotel moderator can't manage an airline: the chosen provider no longer fits.
    setDraft((d) => ({ ...d, role: next, provider: null }));
    setErrors((e) => ({ ...e, provider: undefined, role: undefined }));
  }

  function generate() {
    setField("temporaryPassword", generateTemporaryPassword());
    setErrors((e) => ({ ...e, temporaryPassword: undefined }));
  }

  function showErrors(found: ModeratorErrors, form: HTMLFormElement, other: string | null) {
    const count = Object.values(found).filter(Boolean).length;
    setFormError(other);
    setShowSummary(count >= 2);
    requestAnimationFrame(() => {
      if (count >= 2) summaryRef.current?.focus();
      else if (count === 1) focusFirstError(form);
      else if (other) formErrorRef.current?.focus();
    });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setFormError(null);
    setBusy(true);
    try {
      const moderator = await createModerator(draft);
      setErrors({});
      setShowSummary(false);
      toast({ tone: "success", title: `${moderator.name}'s account was created` });
      setCreated({ moderator, provider: draft.provider!, temporaryPassword: draft.temporaryPassword });
    } catch (err) {
      if (err instanceof ModeratorDraftInvalidError) {
        setErrors(err.fields);
        showErrors(err.fields, form, null);
        return;
      }
      const apiError = err instanceof ApiError ? err : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Please try again.");
      if (apiError.code === "SESSION_EXPIRED") return; // api() is already sending the admin to sign in
      const mapped = mapModeratorError(apiError, role);
      if (mapped.forbidden) return setForbidden(true);
      // The role picker has no inline error slot: a role error reads in the form-level alert.
      const { role: roleError, ...fields } = mapped.fields;
      setErrors(fields);
      showErrors(fields, form, [mapped.formError, roleError].filter(Boolean).join(" ") || null);
    } finally {
      setBusy(false);
    }
  }

  const problems = (Object.keys(errors) as ModeratorField[]).filter((f) => errors[f]);
  const sections = [
    { id: "role-section", label: "Role", status: "complete" as const },
    { id: "provider-section", label: kindLabel, status: status(Boolean(errors.provider), Boolean(draft.provider)) },
    {
      id: "account-section",
      label: "Account",
      status: status(Boolean(errors.name || errors.email), !MODERATOR_RULES.name(draft) && !MODERATOR_RULES.email(draft)),
    },
    {
      id: "password-section",
      label: "Temporary password",
      status: status(Boolean(errors.temporaryPassword), !MODERATOR_RULES.temporaryPassword(draft)),
    },
  ];

  return (
    <>
      <ManagementFormLayout
        onSubmit={onSubmit}
        aria-label="New moderator"
        header={<PageHeader density="compact" title="New moderator" meta="Create an account that manages one hotel or airline." />}
        sections={sections}
        dirty={dirty}
        problems={problems.length ? `${problems.length} ${problems.length === 1 ? "field needs" : "fields need"} attention` : undefined}
        actions={
          <>
            <ButtonLink href={CANCEL_HREF} variant="ghost">Cancel</ButtonLink>
            <Button type="submit" variant="primary" loading={busy} loadingLabel="Creating account…">
              Create moderator
            </Button>
          </>
        }
      >
        {showSummary && problems.length >= 2 ? (
          <div ref={summaryRef} tabIndex={-1} className={styles.summary}>
            <Alert tone="danger" title={`${problems.length} fields need attention`}>
              <ul className={styles.problemList}>
                {problems.map((f) => (
                  <li key={f}>
                    <a href={`#${FIELD_IDS[f]}`}>{f === "provider" ? kindLabel : FIELD_LABELS[f]}: {errors[f]}</a>
                  </li>
                ))}
              </ul>
            </Alert>
          </div>
        ) : null}

        {formError ? (
          <div ref={formErrorRef} tabIndex={-1} className={styles.summary}>
            <Alert tone="danger" title="The account couldn't be created">{formError}</Alert>
          </div>
        ) : null}

        <fieldset disabled={busy} className={styles.fields}>
          <FormSection id="role-section" title="Role" description="What the moderator manages. Changing it clears the provider below.">
            <div className={styles.full} id={FIELD_IDS.role}>
              <SegmentedControl<ModeratorRole>
                legend="Role"
                name="role"
                options={[
                  { value: "HOTEL_MODERATOR", label: "Hotel moderator" },
                  { value: "AIRLINE_MODERATOR", label: "Airline moderator" },
                ]}
                value={role}
                onChange={switchRole}
              />
            </div>
          </FormSection>

          <FormSection id="provider-section" title={kindLabel} description={`The ${kind} this moderator manages. Each moderator manages exactly one.`}>
            <Combobox<ProviderOption>
              key={role}
              id={FIELD_IDS.provider}
              name="provider"
              label={kindLabel}
              placeholder={`Start typing ${kind === "hotel" ? "a hotel" : "an airline"} name`}
              help={`Only active ${kind}s are listed.`}
              value={draft.provider}
              error={errors.provider}
              onChange={(provider) => setField("provider", provider)}
              search={search}
              optionKey={(p) => p.id}
              optionLabel={(p) => p.name}
              renderOption={(p) => (
                <span className={styles.option}>
                  <Icon name={p.type === "hotel" ? "hotel" : "plane"} size={16} className={styles.optionIcon} />
                  {p.name}
                </span>
              )}
            />
          </FormSection>

          <FormSection id="account-section" title="Account" description="They sign in with this email.">
            <TextField
              id={FIELD_IDS.name}
              label={FIELD_LABELS.name}
              name="name"
              autoComplete="off"
              maxLength={MAX_NAME_LENGTH}
              value={draft.name}
              error={errors.name}
              onChange={(e) => setField("name", e.target.value)}
              onBlur={() => {
                if (draft.name.trim()) check("name");
              }}
            />
            <TextField
              id={FIELD_IDS.email}
              label={FIELD_LABELS.email}
              name="email"
              type="email"
              autoComplete="off"
              spellCheck={false}
              value={draft.email}
              error={errors.email}
              onChange={(e) => setField("email", e.target.value)}
              onBlur={() => {
                if (draft.email.trim()) check("email");
              }}
            />
          </FormSection>

          <FormSection
            id="password-section"
            title="Temporary password"
            description="They must change it the first time they sign in. It isn't emailed, so share it securely."
          >
            <div className={styles.passwordRow}>
              <TextField
                id={FIELD_IDS.temporaryPassword}
                label={FIELD_LABELS.temporaryPassword}
                name="temporaryPassword"
                type="text"
                mono
                autoComplete="new-password"
                spellCheck={false}
                help={PASSWORD_HELP}
                value={draft.temporaryPassword}
                error={errors.temporaryPassword}
                onChange={(e) => setField("temporaryPassword", e.target.value)}
                onBlur={() => {
                  if (draft.temporaryPassword) check("temporaryPassword");
                }}
                className={styles.passwordField}
              />
              <Button variant="secondary" iconStart="lock" onClick={generate} className={styles.generate}>
                Generate
              </Button>
            </div>
          </FormSection>
        </fieldset>
      </ManagementFormLayout>
      <ConfirmDialog
        open={leaveTo !== null}
        onCancel={() => setLeaveTo(null)}
        onConfirm={() => {
          leaving.current = true;
          setLeaveTo(null);
          if (leaveTo) router.push(leaveTo);
        }}
        title="Discard this moderator?"
        body="The details you entered won't be saved."
        tone="destructive"
        confirmLabel="Discard moderator"
        cancelLabel="Keep editing"
      />
    </>
  );
}
