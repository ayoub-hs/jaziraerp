import { useEffect, useRef } from 'react';

const dialogStack: HTMLElement[] = [];

/**
 * Shared dialog behavior for modals that render a fixed overlay:
 * - marks the node as a modal dialog,
 * - moves focus into it and keeps Tab/Shift+Tab inside,
 * - closes the topmost dialog on Escape,
 * - hides lower dialogs from assistive technology while a nested one is open,
 * - restores the previous focus on unmount.
 *
 * The returned ref must be placed on the dialog card, not the backdrop.
 */
export function useDialogA11y<T extends HTMLElement = HTMLDivElement>(
  isOpen: boolean,
  onClose?: () => void,
  selector?: string
) {
  const dialogRef = useRef<T>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const node = selector
      ? document.querySelector<T>(selector)
      : dialogRef.current;
    if (!node) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousDialog = dialogStack[dialogStack.length - 1] || null;
    dialogStack.push(node);
    node.setAttribute('role', node.getAttribute('role') || 'dialog');
    node.setAttribute('aria-modal', 'true');
    if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1');
    if (!node.hasAttribute('aria-label') && !node.hasAttribute('aria-labelledby')) {
      const heading = node.querySelector<HTMLElement>('h1, h2, h3, [data-dialog-title]');
      if (heading) {
        if (!heading.id) heading.id = `dialog-title-${Math.random().toString(36).slice(2, 10)}`;
        node.setAttribute('aria-labelledby', heading.id);
      }
    }
    if (previousDialog && previousDialog !== node) {
      previousDialog.setAttribute('aria-hidden', 'true');
    }

    const focusables = (): HTMLElement[] => Array.from(
      node.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      )
    );

    const firstInput = node.querySelector<HTMLElement>(
      'input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
    );
    (firstInput || focusables()[0] || node).focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== node) return;
      if (event.key === 'Escape' && closeRef.current) {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const index = dialogStack.lastIndexOf(node);
      if (index >= 0) dialogStack.splice(index, 1);
      if (previousDialog && previousDialog !== node) {
        previousDialog.removeAttribute('aria-hidden');
      }
      previousFocus?.focus?.();
    };
  }, [isOpen, selector]);

  return dialogRef;
}
