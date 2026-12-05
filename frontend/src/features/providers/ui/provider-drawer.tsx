"use client";

import Link from "next/link";
import { Alert, Badge, Button, Dialog } from "@/src/components/ui";
import { formatDate } from "@/src/lib/format";
import { PROVIDER_KIND_LABELS, providerStatusDisplay } from "../domain/provider.rules";
import type { ProviderRow, StatusAction } from "../domain/provider.types";
import styles from "./providers-view.module.css";

export type ProviderDrawerProps = {
  provider: ProviderRow | null;
  onClose: () => void;
  onRequestChange: (provider: ProviderRow, action: StatusAction) => void;
};

/** A7 right-hand drawer: one provider's details and its single status action (ACC-15). */
export function ProviderDrawer({ provider, onClose, onRequestChange }: ProviderDrawerProps) {
  const status = provider ? providerStatusDisplay(provider.isActive) : null;
  return (
    <Dialog
      open={Boolean(provider)}
      onClose={onClose}
      placement="right"
      size="md"
      title={provider?.name ?? "Provider"}
      description={provider ? PROVIDER_KIND_LABELS[provider.type] : undefined}
      footer={
        provider ? (
          <>
            <Button variant="secondary" onClick={onClose}>Close</Button>
            {provider.isActive ? (
              <Button variant="danger" onClick={() => onRequestChange(provider, "deactivate")}>
                Deactivate {PROVIDER_KIND_LABELS[provider.type].toLowerCase()}
              </Button>
            ) : (
              <Button variant="secondary" iconStart="undo" onClick={() => onRequestChange(provider, "reactivate")}>
                Reactivate {PROVIDER_KIND_LABELS[provider.type].toLowerCase()}
              </Button>
            )}
          </>
        ) : null
      }
    >
      {provider && status ? (
        <>
          <dl className={styles.drawerGrid}>
            <div className={styles.drawerItem}>
              <dt>Status</dt>
              <dd><Badge tone={status.tone}>{status.label}</Badge></dd>
            </div>
            <div className={styles.drawerItem}>
              <dt>Type</dt>
              <dd>{PROVIDER_KIND_LABELS[provider.type]}</dd>
            </div>
            <div className={styles.drawerItem}>
              <dt>Added</dt>
              <dd>{provider.createdAt ? formatDate(provider.createdAt, "UTC") : "Not recorded"}</dd>
            </div>
            <div className={styles.drawerItem}>
              <dt>{PROVIDER_KIND_LABELS[provider.type]} id</dt>
              <dd className="dg-mono">{provider.id}</dd>
            </div>
            {provider.type === "hotel" && provider.isActive ? (
              <div className={styles.drawerItem}>
                <dt>Public page</dt>
                <dd>
                  <Link href={`/hotels/${provider.id}`} target="_blank" rel="noopener noreferrer" className={styles.drawerLink}>
                    View the hotel&apos;s page<span className="dg-sr-only"> (opens in a new tab)</span>
                  </Link>
                </dd>
              </div>
            ) : null}
          </dl>
          {provider.isActive ? null : (
            <Alert tone="info" title="Hidden from travelers" className={styles.inactiveNote}>
              Its listings can&apos;t be found or booked until it&apos;s reactivated. Confirmed bookings stay valid.
            </Alert>
          )}
        </>
      ) : null}
    </Dialog>
  );
}
