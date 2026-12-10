"use client";

import { Button, IconButton, MenuList, Popover } from "@/src/components/ui";
import styles from "./Planner.module.css";

const MENU_WIDTH = 208;

export function ActionsMenu({
  label,
  items,
  disabled = false,
  compact = false,
}: {
  label: string;
  items: { label: string; onSelect: () => void; disabled?: boolean }[];
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <Popover
      label={label}
      width={MENU_WIDTH}
      trigger={(props) =>
        compact ? (
          <IconButton
            {...props}
            icon="chevronDown"
            label={label}
            title={label}
            disabled={disabled}
          />
        ) : (
          <Button
            {...props}
            variant="ghost"
            disabled={disabled}
            aria-label={label}
          >
            Options
          </Button>
        )
      }
    >
      {(close) => (
        <div className={styles.menuItems}>
          <MenuList>
            {items.map((item) => (
              <li key={item.label}>
                <Button
                  variant="ghost"
                  disabled={item.disabled}
                  onClick={(event) => {
                    const panelId = event.currentTarget.closest('[role="region"]')?.id;
                    if (panelId)
                      document.querySelector<HTMLButtonElement>(`[aria-controls="${panelId}"]`)?.focus();
                    close();
                    item.onSelect();
                  }}
                >
                  {item.label}
                </Button>
              </li>
            ))}
          </MenuList>
        </div>
      )}
    </Popover>
  );
}
