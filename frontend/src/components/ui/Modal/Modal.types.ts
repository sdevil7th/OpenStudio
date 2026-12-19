import type { KeyboardEventHandler, ReactNode } from 'react';

/**
 * Modal size variants
 */
export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | 'workspace';

/**
 * Modal component props
 */
export interface ModalProps {
  /**
   * Whether the modal is open
   */
  isOpen: boolean;

  /**
   * Close handler
   */
  onClose: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;

  /**
   * Modal size
   * @default 'md'
   */
  size?: ModalSize;

  /**
   * Let the content supply its own spacing and scroll regions.
   * @default false
   */
  fullHeight?: boolean;

  /**
   * Modal title
   */
  title?: string;

  /**
   * Modal content
   */
  children: ReactNode;

  /**
   * Footer content (typically buttons)
   */
  footer?: ReactNode;

  /**
   * Close on overlay click
   * @default true
   */
  closeOnOverlayClick?: boolean;

  /**
   * Close on Escape key
   * @default true
   */
  closeOnEscape?: boolean;

  /**
   * Show close button in header
   * @default true
   */
  showCloseButton?: boolean;

  /**
   * Additional custom class names
   */
  className?: string;
}

/**
 * Modal header props
 */
export interface ModalHeaderProps {
  /**
   * Header title
   */
  title: string;

  /**
   * Close handler
   */
  onClose?: () => void;

  /**
   * Show close button
   * @default true
   */
  showCloseButton?: boolean;
}

/**
 * Modal content props
 */
export interface ModalContentProps {
  /**
   * Content children
   */
  children: ReactNode;

  /**
   * Additional custom class names
   */
  className?: string;
}

/**
 * Modal footer props
 */
export interface ModalFooterProps {
  /**
   * Footer children (typically buttons)
   */
  children: ReactNode;

  /**
   * Additional custom class names
   */
  className?: string;
}

/**
 * Keep the desktop cap in width itself so max-w-full on a caller cannot
 * expand the panel. The overlay supplies the viewport margins.
 */
export const modalSizeStyles: Record<ModalSize, string> = {
  'sm': 'w-[min(100%,400px)]',
  'md': 'w-[min(100%,600px)]',
  'lg': 'w-[min(100%,700px)]',
  'xl': 'w-[min(100%,900px)]',
  'workspace': 'w-[min(100%,1160px)]',
};
