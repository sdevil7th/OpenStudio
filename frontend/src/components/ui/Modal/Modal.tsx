import { Dialog, DialogPanel, Transition, TransitionChild } from '@headlessui/react';
import { ModalHeader } from './ModalHeader';
import { Fragment } from 'react';
import classNames from 'classnames';
import { ModalProps, modalSizeStyles } from './Modal.types';
import { ModalFooter } from './ModalFooter';
import {
  guardModalContextMenu,
  guardModalPointerEvent,
  modalPointerBoundaryProps,
} from '../../../utils/modalEventGuards';
import {
  routeModalShortcutEvent,
  useModalShortcutScope,
} from '../../../utils/modalShortcutScope';
import { activateShortcutContext } from '../../../utils/shortcutContext';
import { handleDialogTab } from '../../../utils/dialogTabNavigation';

/**
 * Modal Component
 *
 * A modal dialog component built on Headless UI Dialog.
 * Handles focus trap, backdrop, escape key, and accessibility automatically.
 * Used for settings, configurations, and other dialog interactions.
 *
 * @example
 * ```tsx
 * // Basic modal with title and footer
 * <Modal
 *   isOpen={isOpen}
 *   onClose={handleClose}
 *   size="md"
 *   title="Project Settings"
 *   footer={
 *     <>
 *       <Button variant="secondary" onClick={handleCancel}>
 *         Cancel
 *       </Button>
 *       <Button variant="primary" onClick={handleApply}>
 *         Apply
 *       </Button>
 *     </>
 *   }
 * >
 *   <div className="space-y-4">
 *     { /* Modal content here }
 *   </div>
 * </Modal>
 *
 * // Custom modal without built-in header/footer
 * <Modal
 *   isOpen={isOpen}
 *   onClose={handleClose}
 *   size="lg"
 * >
 *   <ModalHeader title="Custom Modal" onClose={handleClose} />
 *   <ModalContent>
 *     {/* Custom content here }
 *   </ModalContent>
 *   <ModalFooter>
 *     <Button onClick={handleClose}>Close</Button>
 *   </ModalFooter>
 * </Modal>
 * ```
 */
export function Modal({
  isOpen,
  onClose,
  onKeyDown,
  size = 'md',
  fullHeight = false,
  title,
  children,
  footer,
  closeOnOverlayClick = true,
  closeOnEscape = true,
  showCloseButton = true,
  className,
}: ModalProps) {
  useModalShortcutScope(isOpen, onClose, closeOnEscape);

  // Keyboard closure is owned by modal.close below. Headless UI's onClose is
  // retained only for its outside-click path, so unassigning/rebinding the
  // action cannot be bypassed by the library's built-in raw-Escape handler.
  const handleClose = () => {
    if (closeOnOverlayClick) {
      onClose();
    }
  };

  return (
    <Transition show={isOpen} as={Fragment}>
      <Dialog
        as="div"
        className="fixed inset-0 z-[10000]"
        data-modal-root="true"
        {...modalPointerBoundaryProps}
        onClose={handleClose}
        onContextMenu={guardModalContextMenu}
        onPointerDownCapture={() => activateShortcutContext({ kind: 'modal' })}
        onFocusCapture={() => activateShortcutContext({ kind: 'modal' })}
        onKeyDown={(event) => {
          const routed = routeModalShortcutEvent(event.nativeEvent);
          if (routed.result !== 'unmatched') event.preventDefault();
          if (routed.result !== 'unmatched' || routed.suppressedHeadlessEscape) {
            // Also mark the React synthetic event. Native stopImmediatePropagation
            // suppresses Headless UI, while this prevents a nested Dialog's key
            // from continuing through React to an outer modal owner.
            event.stopPropagation();
          } else {
            handleDialogTab(event);
          }
        }}
        static={!closeOnEscape && !closeOnOverlayClick}
        aria-label={title || 'Dialog'}
      >
        {/* Backdrop */}
        <TransitionChild
          as={Fragment}
          enter="ease-out duration-150 motion-reduce:duration-0"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="ease-in duration-100 motion-reduce:duration-0"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div
            data-ui-motion
            data-modal-overlay="true"
            className="fixed inset-0 bg-black/55"
            aria-hidden="true"
            onContextMenu={guardModalContextMenu}
          />
        </TransitionChild>

        {/* Modal container */}
        <div
          className="fixed inset-0 flex items-center justify-center p-4"
          data-modal-overlay="true"
          onContextMenu={guardModalContextMenu}
        >
          <TransitionChild
            as={Fragment}
            enter="ease-out duration-150 motion-reduce:duration-0"
            enterFrom="opacity-0 translate-y-1 motion-reduce:translate-y-0"
            enterTo="opacity-100 translate-y-0"
            leave="ease-in duration-100 motion-reduce:duration-0"
            leaveFrom="opacity-100 translate-y-0"
            leaveTo="opacity-0 translate-y-1 motion-reduce:translate-y-0"
          >
            <DialogPanel
              onKeyDown={onKeyDown}
              data-ui-motion
              data-modal-panel="true"
              onContextMenu={guardModalContextMenu}
              onMouseDown={guardModalPointerEvent}
              onMouseMove={guardModalPointerEvent}
              onMouseUp={guardModalPointerEvent}
              onPointerDown={guardModalPointerEvent}
              onPointerMove={guardModalPointerEvent}
              onPointerUp={guardModalPointerEvent}
              className={classNames(
                'min-w-0 bg-daw-panel border border-daw-border-light rounded-lg shadow-2xl',
                modalSizeStyles[size],
                'flex max-h-[90dvh] flex-col overflow-hidden',
                className
              )}
            >
              {title && <ModalHeader title={title} onClose={onClose} showCloseButton={showCloseButton} />}

              {/* Content */}
              <div className={classNames('flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain', !fullHeight && 'p-4')}>
                {children}
              </div>

              {footer && <ModalFooter>{footer}</ModalFooter>}
            </DialogPanel>
          </TransitionChild>
        </div>
      </Dialog>
    </Transition>
  );
}
