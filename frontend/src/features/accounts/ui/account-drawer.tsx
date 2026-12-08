"use client";

import { Alert, Button, Dialog, StatusBadge } from "@/src/components/ui";
import { formatDate } from "@/src/lib/format";
import { availableActions, noActionsReason, ROLE_LABELS } from "../domain/account.rules";
import type { AccountAction, AccountRow } from "../domain/account.types";
import { TemporaryPassword } from "./temporary-password";
import styles from "./accounts-view.module.css";

export type AccountDrawerProps = {
  account: AccountRow | null;
  /** Set right after a reset of this account; shown once. */
  temporaryPassword: string | null;
  onClose: () => void;
  onRequestAction: (account: AccountRow, action: AccountAction) => void;
};

/** A7 right-hand drawer: one account's details and the actions the backend allows on it. */
export function AccountDrawer({ account, temporaryPassword, onClose, onRequestAction }: AccountDrawerProps) {
  const actions = account ? availableActions(account) : [];
  const reason = account ? noActionsReason(account) : null;
  return (
    <Dialog
      open={Boolean(account)}
      onClose={onClose}
      placement="right"
      size="md"
      title={account?.name ?? "Account"}
      description={account ? ROLE_LABELS[account.role] : undefined}
      footer={
        account ? (
          <>
            <Button variant="secondary" onClick={onClose}>{temporaryPassword ? "Done" : "Close"}</Button>
            {/* Hidden while a new password shows: another reset would silently invalidate it. */}
            {actions.includes("reset") && !temporaryPassword ? (
              <Button variant="secondary" iconStart="lock" onClick={() => onRequestAction(account, "reset")}>
                Reset password
              </Button>
            ) : null}
            {actions.includes("reactivate") ? (
              <Button variant="secondary" iconStart="undo" onClick={() => onRequestAction(account, "reactivate")}>
                Reactivate
              </Button>
            ) : null}
            {actions.includes("suspend") ? (
              <Button variant="secondary" iconStart="ban" onClick={() => onRequestAction(account, "suspend")}>
                Suspend
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {account ? (
        <div className={styles.drawerBody}>
          {temporaryPassword ? <TemporaryPassword name={account.name} password={temporaryPassword} /> : null}
          <dl className={styles.drawerGrid}>
            <div className={styles.drawerItem}>
              <dt>Status</dt>
              <dd><StatusBadge kind="account" status={account.status} /></dd>
            </div>
            <div className={styles.drawerItem}>
              <dt>Email</dt>
              <dd>{account.email}</dd>
            </div>
            <div className={styles.drawerItem}>
              <dt>Role</dt>
              <dd>{ROLE_LABELS[account.role]}</dd>
            </div>
            <div className={styles.drawerItem}>
              <dt>Registered</dt>
              <dd>{account.registeredAt ? formatDate(account.registeredAt, "UTC") : "Not recorded"}</dd>
            </div>
            <div className={styles.drawerItem}>
              <dt>Account id</dt>
              <dd className="dg-mono">{account.id}</dd>
            </div>
          </dl>
          {reason ? <Alert tone="info" title="No actions available">{reason}</Alert> : null}
        </div>
      ) : null}
    </Dialog>
  );
}
