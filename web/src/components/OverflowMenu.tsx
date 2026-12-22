import { useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import styles from './OverflowMenu.module.css';

/**
 * Reusable overflow (⋯) action panel (T125; docs/03_UI_Spec.md "Revision 9.1 — conversation
 * actions"). Same disclosure pattern as the chat title and account menus (not an ARIA menu): a
 * button with aria-expanded/aria-controls opens a panel of plain buttons. Escape or a tap
 * outside closes it and returns focus to the button; Arrow Up/Down, Home and End move between
 * items. Callers pass the items, so later actions (Pin, Archive, Move to project) slot in without
 * a new component once their backend is approved.
 */
export interface OverflowItem {
  key: string;
  icon: IconName;
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  disabledReason?: string;
}

interface OverflowMenuProps {
  id: string;
  /** Accessible name of the ⋯ button, e.g. "More options for “title”". */
  label: string;
  items: OverflowItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Extra class for the wrapper (e.g. to show the button only on hover on desktop). */
  className?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}

export function OverflowMenu({
  id,
  label,
  items,
  open,
  onOpenChange,
  className,
  buttonRef,
}: OverflowMenuProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const ownButton = useRef<HTMLButtonElement | null>(null);
  // Opens upward when there is no room below (e.g. the last row near the bottom of the sidebar).
  const [up, setUp] = useState(false);

  useLayoutEffect(() => {
    if (!open) {
      setUp(false);
      return;
    }
    const panel = panelRef.current;
    const trigger = ownButton.current;
    if (!panel || !trigger) return;
    // Room is measured inside the nearest scroll container, which clips the panel.
    let top = 0;
    let bottom = window.innerHeight;
    for (let el = trigger.parentElement; el; el = el.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
      const box = el.getBoundingClientRect();
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
      break;
    }
    const button = trigger.getBoundingClientRect();
    const needed = panel.offsetHeight + 8;
    setUp(bottom - button.bottom < needed && button.top - top > needed);
  }, [open]);

  const setButton = (el: HTMLButtonElement | null) => {
    ownButton.current = el;
    if (typeof buttonRef === 'function') buttonRef(el);
    else if (buttonRef) (buttonRef as { current: HTMLButtonElement | null }).current = el;
  };

  const close = (refocus: boolean) => {
    onOpenChange(false);
    if (refocus) ownButton.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    // Focus the first enabled item, so keyboard and screen-reader users land inside the panel.
    panelRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) onOpenChange(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Capture phase: closes this panel before the drawer's own Escape handler.
        event.stopPropagation();
        onOpenChange(false);
        ownButton.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, onOpenChange]);

  const onPanelKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      panelRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
    );
    if (buttons.length === 0) return;
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = (at + 1) % buttons.length;
    else if (event.key === 'ArrowUp') next = (at - 1 + buttons.length) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else if (event.key === 'Tab') {
      onOpenChange(false); // leaving the panel closes it; focus moves on naturally
      return;
    }
    if (next !== null) {
      event.preventDefault();
      buttons[next]?.focus();
    }
  };

  return (
    <div className={`${styles.root} ${className ?? ''}`} ref={rootRef}>
      <Button
        iconOnly
        ref={setButton}
        className={styles.trigger}
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => onOpenChange(!open)}
      >
        <Icon name="more" />
      </Button>
      {open ? (
        <div
          id={id}
          className={`${styles.panel} ${up ? styles.up : ''}`}
          ref={panelRef}
          onKeyDown={onPanelKey}
        >
          {items.map((item) => (
            <Button
              key={item.key}
              variant={item.danger ? 'danger' : 'secondary'}
              className={styles.item}
              disabled={item.disabled ?? false}
              {...(item.disabled && item.disabledReason ? { disabledReason: item.disabledReason } : {})}
              onClick={() => {
                close(true);
                item.onSelect();
              }}
            >
              <Icon name={item.icon} size={18} />
              {item.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
