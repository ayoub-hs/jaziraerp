import React, { useId } from 'react';
import { X } from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
  mobileSheet?: boolean;
  className?: string;
}

const SIZES = {
  sm: 'max-w-sm',
  md: 'max-w-xl',
  lg: 'max-w-3xl'
};

/**
 * Shared accessible modal surface. Existing custom modals can keep their
 * layout; new/migrated ones use this to get one dialog, a focus trap, Escape,
 * focus return and a mobile bottom sheet without duplicating the overlay.
 */
export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  footer,
  size = 'md',
  mobileSheet = false,
  className = ''
}) => {
  const titleId = useId();
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 print:static print:block print:bg-white print:p-0" role="presentation">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`w-full ${SIZES[size]} max-h-[92dvh] bg-surface-container border border-surface-container-highest/60 overflow-hidden flex flex-col text-on-surface outline-none ${
          mobileSheet ? 'rounded-t-2xl sm:rounded-2xl' : 'rounded-2xl'
        } print:border-none print:shadow-none print:max-h-none print:w-full print:max-w-none ${className}`}
      >
        <header className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-surface-container-highest/60 bg-surface-container-low">
          <h2 id={titleId} className="font-headline font-bold text-base">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant print:hidden"
          >
            <X className="w-5 h-5" />
          </button>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto p-4">{children}</div>
        {footer && (
          <footer className="shrink-0 px-4 py-3 border-t border-surface-container-highest/60 bg-surface-container-low print:hidden">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
};

export interface DrawerProps extends ModalProps {
  side?: 'bottom';
}

/** Mobile-first drawer; currently a bottom sheet, the only drawer used by the POS. */
export const Drawer: React.FC<DrawerProps> = (props) => (
  <Modal {...props} mobileSheet />
);
