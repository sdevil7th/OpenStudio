import { useState, useRef, useEffect, useLayoutEffect, useId, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight } from "lucide-react";
import { Button } from "../ui";
import { placePopup } from "../../utils/popupPlacement";
import { useTransientOverlayShortcutScope } from "../../utils/modalShortcutScope";
import { matchesActionShortcut } from "../../utils/globalShortcutDispatcher";
import { executeAvailableRegisteredAction, getRegisteredActionAvailability, type RegisteredActionParameters } from "../../store/actionRegistry";
import { getActiveShortcutContext, type EditShortcutContext } from "../../utils/shortcutContext";
import { useDAWStore } from "../../store/useDAWStore";
import { usePitchEditorStore } from "../../store/pitchEditorStore";
import { useShallow } from "zustand/shallow";

interface MenuItemProps {
  label: string; shortcut?: string; onClick?: () => void; disabled?: boolean;
  dividerAfter?: boolean; submenu?: MenuItemProps[]; checked?: boolean;
  actionId?: string;
  targetContext?: EditShortcutContext;
  parameters?: RegisteredActionParameters;
}
interface MenuDropdownProps { label: string; items: MenuItemProps[]; className?: string; triggerIcon?: React.ReactNode }

function MenuList({ items, anchor, label, owner, context, nested = false, close, back, autoFocus = false }: {
  items: MenuItemProps[]; anchor: HTMLElement; label: string; owner: string;
  nested?: boolean; close: () => void; back: () => void; autoFocus?: boolean;
  context: EditShortcutContext;
}) {
  useDAWStore(useShallow(s => [s.tracks, s.selectedTrackId, s.selectedTrackIds, s.selectedClipId, s.selectedClipIds,
    s.selectedNoteIds, s.timeSelection, s.razorEdits, s.clipboard, s.canUndo, s.canRedo, s.historyBusy, s.isProjectLoading, s.globalLocked, s.lockSettings]));
  usePitchEditorStore(useShallow(s => [s.undoStack, s.redoStack]));
  items = items.map(item => ({ ...item, disabled: item.disabled || (!!item.actionId
    && !getRegisteredActionAvailability(item.actionId, item.targetContext ?? context, item.parameters).enabled) }));
  const ref = useRef<HTMLDivElement>(null);
  const [child, setChild] = useState<{ index: number; anchor: HTMLElement; focus: boolean } | null>(null);
  useTransientOverlayShortcutScope(!child, () => {
    back();
    anchor.focus({ preventScroll: true });
  });
  const [position, setPosition] = useState({ left: 8, top: 32 });
  useLayoutEffect(() => {
    const place = () => {
      const box = anchor.getBoundingClientRect();
      const menu = ref.current!;
      const next = placePopup(
        { width: window.innerWidth, height: window.innerHeight },
        menu.getBoundingClientRect(),
        nested ? { x: box.right - 1, y: box.top - 4, flipAt: box.left + 1 } : { x: box.left, y: box.bottom },
      );
      setPosition(old => old.left === next.left && old.top === next.top ? old : next);
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    if (autoFocus) ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [anchor, nested, autoFocus]);
  return createPortal(<div ref={ref} role="menu" aria-label={`${label} menu`} data-menu-owner={owner}
    className="fixed left-[var(--menu-left)] top-[var(--menu-top)] z-[10000] flex max-h-[min(80dvh,calc(100dvh-16px))] overscroll-contain w-max min-w-[min(12rem,calc(100vw-16px))] max-w-[calc(100vw-16px)] flex-col overflow-y-auto rounded-lg border border-daw-border-light bg-daw-panel p-1 shadow-xl"
    style={{ "--menu-left": `${position.left}px`, "--menu-top": `${position.top}px` } as CSSProperties}
    onKeyDown={event => {
      if (event.target instanceof HTMLElement && !ref.current?.contains(event.target)) return;
      const rows = [...ref.current!.querySelectorAll<HTMLButtonElement>(':scope > div > button:not([disabled])')];
      const index = rows.indexOf(document.activeElement as HTMLButtonElement);
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        rows[event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
      } else if (event.key === "ArrowLeft" || (event.key === "Escape" && matchesActionShortcut(event.nativeEvent, "modal.close"))) {
        event.preventDefault(); event.stopPropagation(); back(); anchor.focus();
      }
    }}>
    {items.map((item, index) => <div key={`${index}:${item.label}`}>
      <button type="button" role="menuitem" aria-label={item.label} disabled={item.disabled} aria-disabled={item.disabled || undefined}
        aria-haspopup={item.submenu ? "menu" : undefined} aria-expanded={item.submenu ? child?.index === index : undefined}
        className="flex w-full items-center justify-between gap-4 rounded px-2 py-1.5 text-left text-sm text-daw-text enabled:hover:bg-daw-selection aria-expanded:bg-daw-selection focus-visible:bg-daw-selection focus-visible:outline-none disabled:cursor-not-allowed disabled:text-daw-text-muted"
        onMouseMove={event => {
          if (child?.index === index) return;
          if (item.submenu && !item.disabled) setChild({ index, anchor: event.currentTarget, focus: false });
          else if (child) setChild(null);
        }}
        onKeyDown={event => { if (event.key === "ArrowRight" && item.submenu) { event.preventDefault(); event.stopPropagation(); setChild({ index, anchor: event.currentTarget, focus: true }); } }}
        onClick={event => {
          if (item.submenu) setChild({ index, anchor: event.currentTarget, focus: event.detail === 0 });
          else {
            close();
            if (!item.actionId) item.onClick?.();
            else if (executeAvailableRegisteredAction(item.actionId, item.targetContext ?? context, item.parameters) === "handled" && !item.parameters) {
              useDAWStore.getState().trackRecentAction(item.actionId);
            }
          }
        }}>
        <span className="flex min-w-0 items-center gap-2"><span className="w-4 shrink-0 text-daw-text">{item.checked && <Check size={14} />}</span><span className="wrap-anywhere">{item.label}</span></span>
        <span className="flex shrink-0 items-center gap-2">{item.shortcut && <span className="text-xs tabular-nums text-daw-text/70">{item.shortcut}</span>}{item.submenu && <ChevronRight size={14} />}</span>
      </button>
      {item.dividerAfter && <div role="separator" className="mx-2 my-1 border-t border-daw-border" />}
    </div>)}
    {child && items[child.index]?.submenu && <MenuList items={items[child.index].submenu!} anchor={child.anchor} label={items[child.index].label} owner={owner} context={context} nested close={close} back={() => setChild(null)} autoFocus={child.focus} />}
  </div>, document.body);
}

export function MenuDropdown({ label, items, className = "", triggerIcon }: MenuDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const owner = useId();
  const origin = useRef(getActiveShortcutContext());
  const previousOpen = useRef(false);
  if (isOpen && !previousOpen.current) origin.current = getActiveShortcutContext();
  previousOpen.current = isOpen;
  const close = () => setIsOpen(false);
  useEffect(() => {
    if (!isOpen) return;
    const outside = (event: MouseEvent) => {
      const target = event.target as Element;
      if (!trigger.current?.contains(target) && target.closest('[data-menu-owner]')?.getAttribute('data-menu-owner') !== owner) close();
    };
    const onFocus = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Element && !trigger.current?.contains(target)
        && target.closest("[data-menu-owner]")?.getAttribute("data-menu-owner") !== owner) close();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("focusin", onFocus);
    };
  }, [isOpen, owner]);
  return <div className={className}>
    <Button ref={trigger} variant="ghost" size={triggerIcon ? "icon-sm" : "sm"} active={isOpen} onClick={event => { setKeyboardOpen(event.detail === 0); setIsOpen(!isOpen); }}
      onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); setKeyboardOpen(true); setIsOpen(true); } }}
      className={triggerIcon ? undefined : "rounded-none px-1.5 py-1 text-xs sm:px-2 xl:px-3 xl:text-sm"} role={triggerIcon ? undefined : "menuitem"} title={triggerIcon ? label : undefined} aria-haspopup="menu" aria-expanded={isOpen} aria-label={`${label} menu`}>{triggerIcon ?? label}</Button>
    {isOpen && trigger.current && <MenuList items={items} anchor={trigger.current} label={label} owner={owner} context={origin.current} close={close} back={close} autoFocus={keyboardOpen} />}
  </div>;
}
export type { MenuItemProps, MenuDropdownProps };
