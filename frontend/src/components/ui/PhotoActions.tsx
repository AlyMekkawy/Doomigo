"use client";

import type { MouseEvent } from "react";
import { IconButton } from "./Button";
import { Icon } from "./Icon";
import { MenuList, Popover } from "./Popover";

export type PhotoActionsProps = {
  /** e.g. "photo 2": names the menu and its button. */
  label: string;
  index: number;
  count: number;
  /** Move this photo to `to`; 0 makes it the cover. */
  onMove: (to: number) => void;
  /** Omit where photos can't be removed (rooms). */
  onRemove?: () => void;
  removeLabel?: string;
  disabled?: boolean;
  /** Placement of the "…" button, e.g. over the photo. */
  className?: string;
};

/**
 * The "…" menu on a photo: make it the cover (the first photo), move it, or remove it.
 * Pair with `openPhotoMenu` on the photo's container so a right-click opens the same menu.
 */
export function PhotoActions({ label, index, count, onMove, onRemove, removeLabel = "Remove", disabled, className }: PhotoActionsProps) {
  return (
    <Popover
      className={className}
      label={`Actions for ${label}`}
      width={220}
      trigger={(props) => <IconButton icon="more" size="sm" label={`Actions for ${label}`} disabled={disabled} {...props} />}
    >
      {(close) => (
        <MenuList>
          {index > 0 ? (
            <>
              <li><button type="button" onClick={() => { close(); onMove(0); }}><Icon name="star" size={16} />Make cover photo</button></li>
              <li><button type="button" onClick={() => { close(); onMove(index - 1); }}><Icon name="chevronLeft" size={16} />Move earlier</button></li>
            </>
          ) : null}
          {index < count - 1 ? (
            <li><button type="button" onClick={() => { close(); onMove(index + 1); }}><Icon name="chevronRight" size={16} />Move later</button></li>
          ) : null}
          {onRemove ? (
            <li><button type="button" onClick={() => { close(); onRemove(); }}><Icon name="trash" size={16} />{removeLabel}</button></li>
          ) : null}
        </MenuList>
      )}
    </Popover>
  );
}

/** onContextMenu for a photo's container: a right-click opens its "…" menu instead of the browser's. */
export function openPhotoMenu(event: MouseEvent<HTMLElement>) {
  const trigger = event.currentTarget.querySelector<HTMLButtonElement>("button[aria-controls]");
  if (!trigger || trigger.disabled) return;
  event.preventDefault();
  trigger.click();
  trigger.focus();
}
