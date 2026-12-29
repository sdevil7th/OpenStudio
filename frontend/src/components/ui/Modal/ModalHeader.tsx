import { DialogTitle } from '@headlessui/react';
import { X } from 'lucide-react';
import { ModalHeaderProps } from './Modal.types';
import { Button } from '../Button';

/**
 * Modal Header Component
 *
 * A reusable header component for modals when you need more control than the built-in Modal header.
 *
 * @example
 * ```tsx
 * <Modal isOpen={isOpen} onClose={handleClose}>
 *   <ModalHeader title="Settings" onClose={handleClose} />
 *   <ModalContent>...</ModalContent>
 * </Modal>
 * ```
 */
export function ModalHeader({
  title,
  onClose,
  showCloseButton = true,
}: ModalHeaderProps) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-b border-daw-border-light bg-daw-lighter px-4 py-2.5">
      <DialogTitle className="min-w-0 wrap-anywhere text-base leading-6 font-semibold text-daw-text">{title}</DialogTitle>
      {showCloseButton && onClose && (
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          title="Close modal"
          aria-label="Close modal"
          className="shrink-0 text-daw-text hover:bg-daw-selection"
        >
          <X size={16} />
        </Button>
      )}
    </div>
  );
}
