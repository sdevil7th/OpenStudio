import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { placePopup } from "../utils/popupPlacement";
import { ChevronRight } from "lucide-react";
import { guardModalContextMenu, shouldSuppressWorkspaceContextMenu } from "../utils/modalEventGuards";
import { routeModalShortcutEvent, useTransientOverlayShortcutScope } from "../utils/modalShortcutScope";
import { activateShortcutContext } from "../utils/shortcutContext";

export interface MenuItem {
  label: string;
  icon?: React.ReactNode;
  swatchColor?: string;
  shortcut?: string;
  disabled?: boolean;
  disabledReason?: string;
  divider?: boolean;
  submenu?: MenuItem[];
  onClick?: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const submenuCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [submenuOpen, setSubmenuOpen] = useState<number | null>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const focusChild = useRef(false);
  useTransientOverlayShortcutScope(true, onClose);

  const clearSubmenuCloseTimer = () => {
    if (submenuCloseTimerRef.current) {
      clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
  };

  const scheduleSubmenuClose = () => {
    clearSubmenuCloseTimer();
    submenuCloseTimerRef.current = setTimeout(() => {
      setSubmenuOpen(null);
      submenuCloseTimerRef.current = null;
    }, 180);
  };

  // A fixed child can escape the scroll region. Keep both panels within
  // the viewport, including when the parent was opened beside an edge.
  useLayoutEffect(() => {
    const place = () => {
      const menu = menuRef.current;
      if (!menu) return;
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const position = placePopup(viewport, menu.getBoundingClientRect(), { x, y });
      menu.style.left = position.left + "px";
      menu.style.top = position.top + "px";
      const submenu = submenuRef.current;
      const anchor = submenu?.parentElement;
      if (!submenu || !anchor) return;
      const row = anchor.getBoundingClientRect();
      const nested = placePopup(viewport, submenu.getBoundingClientRect(), {
        x: row.right - 1, y: row.top - 4, flipAt: row.left + 1,
      });
      submenu.style.left = nested.left + "px";
      submenu.style.top = nested.top + "px";
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [x, y, submenuOpen, items]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const previous = document.activeElement;
    menu?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected && menu?.contains(document.activeElement)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  const focusSubmenu = () => {
    const child = submenuRef.current;
    if (!child) return;
    focusChild.current = false;
    (child.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? child).focus();
  };

  useLayoutEffect(() => {
    if (focusChild.current) focusSubmenu();
  }, [submenuOpen]);

  const handleMenuKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || (event.shiftKey && event.key !== "Tab")
        || event.nativeEvent.isComposing) return;
    // Respect a custom Close Dialog binding before handling menu navigation.
    if (routeModalShortcutEvent(event.nativeEvent).result !== "unmatched") {
      event.stopPropagation();
      return;
    }
    const current = event.target as HTMLElement;
    const panel = current.closest<HTMLElement>('[role="menu"]');
    if (!panel) return;
    const nested = panel === submenuRef.current;
    const key = event.key;
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) {
      const rows = Array.from(panel.querySelectorAll<HTMLElement>(
        ':scope > [role="menuitem"]:not([aria-disabled="true"])',
      ));
      const index = rows.indexOf(current);
      if (!nested) setSubmenuOpen(null);
      if (rows.length) {
        const next = key === "Home" ? 0 : key === "End" ? rows.length - 1
          : key === "ArrowDown" ? (index + 1) % rows.length
          : (index <= 0 ? rows.length : index) - 1;
        rows[next].focus();
      }
    } else if (key === "ArrowLeft" && nested) {
      panel.parentElement?.focus({ preventScroll: true });
      setSubmenuOpen(null);
    } else if (current.getAttribute("role") === "menuitem" && current.getAttribute("aria-disabled") !== "true"
        && (key === "Enter" || key === " " || (key === "ArrowRight" && current.hasAttribute("aria-haspopup")))) {
      if (current.getAttribute("aria-expanded") === "true") focusSubmenu();
      else {
        focusChild.current = current.hasAttribute("aria-haspopup");
        current.click();
      }
    } else if (key === "Tab") {
      onClose();
    } else return;
    clearSubmenuCloseTimer();
    event.preventDefault();
    event.stopPropagation();
  };

  // Close on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [onClose]);

  useEffect(() => () => clearSubmenuCloseTimer(), []);

  const handleItemClick = (item: MenuItem) => {
    if (item.disabled) return;
    if (item.submenu) return; // Don't close for submenu items
    item.onClick?.();
    onClose();
  };

  return createPortal(
    <div
      ref={menuRef}
      data-context-menu="true"
      role="menu"
      aria-label="Context menu"
      tabIndex={-1}
      onKeyDown={handleMenuKey}
      className="fixed z-[9999] max-h-[calc(100dvh-16px)] w-max min-w-[min(180px,calc(100vw-16px))] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-lg border border-daw-border-light bg-daw-panel p-1 shadow-xl outline-none"
      onScroll={() => setSubmenuOpen(null)}
      onContextMenu={guardModalContextMenu}
      onPointerDownCapture={() => activateShortcutContext({ kind: "modal" })}
      onFocusCapture={() => activateShortcutContext({ kind: "modal" })}
    >
      {items.map((item, index) => {
        if (item.divider) {
          return (
            <div key={index} className="my-1 border-t border-daw-border" />
          );
        }

        return (
          <div
            key={index}
            role="menuitem"
            tabIndex={-1}
            aria-label={item.label}
            aria-disabled={item.disabled || undefined}
            aria-haspopup={item.submenu ? "menu" : undefined}
            aria-expanded={item.submenu ? submenuOpen === index : undefined}
            title={item.disabled ? item.disabledReason : undefined}
            className={`
              relative rounded px-2 py-1.5 flex items-center justify-between gap-4 cursor-pointer
              aria-expanded:bg-daw-selection focus-visible:bg-daw-selection focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-daw-accent
              ${item.disabled ? "text-daw-text-muted cursor-not-allowed" : "text-daw-text hover:bg-daw-selection"}
            `}
            onClick={() => {
              if (item.submenu && !item.disabled) setSubmenuOpen(index);
              else handleItemClick(item);
            }}
            onMouseEnter={() => {
              clearSubmenuCloseTimer();
              setSubmenuOpen(item.submenu && !item.disabled ? index : null);
            }}
            onMouseLeave={() => {
              if (item.submenu && !submenuRef.current?.contains(document.activeElement)) scheduleSubmenuClose();
            }}
          >
            <div className="flex min-w-0 items-center gap-2">
              {item.icon && <span className="w-4 h-4">{item.icon}</span>}
              {item.swatchColor && (
                <span
                  className="w-3.5 h-3.5 rounded-sm border border-white/40 shadow-sm"
                  style={{ backgroundColor: item.swatchColor }}
                />
              )}
              <span className="flex min-w-0 flex-col wrap-anywhere text-sm">{item.label}
                {item.disabled && item.disabledReason && <span className="max-w-64 text-xs text-daw-text-muted">{item.disabledReason}</span>}
              </span>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              {item.shortcut && (
                <span className="text-xs tabular-nums text-daw-text/70">
                  {item.shortcut}
                </span>
              )}
              {item.submenu && <ChevronRight size={14} />}
            </div>

            {/* Submenu */}
            {item.submenu && submenuOpen === index && (
              <div
                ref={submenuRef}
                role="menu"
                tabIndex={-1}
                aria-label={item.label}
                className="fixed z-10 max-h-[calc(100dvh-16px)] w-max min-w-[min(160px,calc(100vw-16px))] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-lg border border-daw-border-light bg-daw-panel p-1 shadow-xl"
                onMouseEnter={clearSubmenuCloseTimer}
                onClick={(event) => event.stopPropagation()}
              >
                {item.submenu.map((subItem, subIndex) => (
                  <div
                    key={subIndex}
                    role="menuitem"
                    tabIndex={-1}
                    aria-disabled={subItem.disabled || undefined}
                    title={subItem.disabled ? subItem.disabledReason : undefined}
                    className={`
                      rounded px-2 py-1.5 text-sm wrap-anywhere cursor-pointer flex items-center justify-between gap-4
                      focus-visible:bg-daw-selection focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-daw-accent
                      ${subItem.disabled ? "text-daw-text-muted cursor-not-allowed" : "text-daw-text hover:bg-daw-selection"}
                    `}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!subItem.disabled) {
                        subItem.onClick?.();
                        onClose();
                      }
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {subItem.icon && <span className="w-4 h-4">{subItem.icon}</span>}
                      {subItem.swatchColor && (
                        <span
                          className="w-3.5 h-3.5 rounded-sm border border-white/40 shadow-sm"
                          style={{ backgroundColor: subItem.swatchColor }}
                        />
                      )}
                      <span>{subItem.label}</span>
                    </div>
                    {subItem.shortcut && (
                      <span className="text-xs tabular-nums text-daw-text/70">
                        {subItem.shortcut}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

// Hook to manage context menu state
export function useContextMenu() {
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: MenuItem[];
  } | null>(null);

  const showContextMenu = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    if (shouldSuppressWorkspaceContextMenu(e.target)) {
      return;
    }
    setContextMenu({ x: e.clientX, y: e.clientY, items });
  };

  const hideContextMenu = () => setContextMenu(null);

  const ContextMenuComponent = contextMenu ? (
    <ContextMenu
      x={contextMenu.x}
      y={contextMenu.y}
      items={contextMenu.items}
      onClose={hideContextMenu}
    />
  ) : null;

  return { showContextMenu, hideContextMenu, ContextMenuComponent };
}
