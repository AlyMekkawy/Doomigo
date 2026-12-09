"use client";

import { Button, IconButton, MenuList, Popover } from "@/src/components/ui";
import { useState, type MouseEvent } from "react";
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
  const [align, setAlign] = useState<"start" | "end">("end");
  const open = (event: MouseEvent<HTMLButtonElement>, toggle: () => void) => {
    const trigger = event.currentTarget.getBoundingClientRect();
    const container = event.currentTarget.closest("main, aside")?.getBoundingClientRect();
    setAlign(trigger.right - MENU_WIDTH < Math.max(0, container?.left ?? 0) + 12 ? "start" : "end");
    toggle();
  };
  return (
    <Popover
      label={label}
      width={MENU_WIDTH}
      align={align}
      trigger={(props) =>
        compact ? (
          <IconButton
            {...props}
            onClick={(event) => open(event, props.onClick)}
            icon="chevronDown"
            label={label}
            title={label}
            disabled={disabled}
          />
        ) : (
          <Button
            {...props}
            onClick={(event) => open(event, props.onClick)}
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
