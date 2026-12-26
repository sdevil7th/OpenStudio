import type { KeyboardEvent } from "react";
import { tabbable } from "tabbable";
import { isMacOS } from "./windowEnvironment";

/**
 * Mac WebKit can skip buttons, including Headless UI's focus guards, and
 * move focus out of the window after the last text field or select. Resolve
 * the live tab order here, after children and remapped shortcuts get priority.
 */
export function handleDialogTab(event: KeyboardEvent<HTMLElement>): void {
  if (!isMacOS || event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey
      || event.defaultPrevented || event.nativeEvent.defaultPrevented || event.nativeEvent.isComposing) {
    return;
  }

  const root = event.currentTarget;
  const target = event.target;
  // React also bubbles keys from nested dialogs and portalled controls.
  if (!(target instanceof Element) || target.closest("[data-modal-root]") !== root) return;

  const controls = tabbable(root).filter(control =>
    control.closest("[data-modal-root]") === root && !control.hasAttribute("data-headlessui-focus-guard"));
  const index = controls.findIndex(control => control === target);
  const next = event.shiftKey
    ? controls[index - 1] ?? controls[controls.length - 1]
    : controls[index + 1] ?? controls[0];

  event.preventDefault();
  (next ?? root).focus();
}
