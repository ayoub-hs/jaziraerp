// @vitest-environment jsdom
import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useDialogA11y } from './useDialogA11y.js';

function Harness({ onClose }: { onClose: () => void }) {
  const [open] = useState(true);
  const ref = useDialogA11y<HTMLDivElement>(open, onClose);
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label="Test dialog" tabIndex={-1}>
      <button type="button">Premier</button>
      <input aria-label="Champ" />
      <button type="button">Dernier</button>
    </div>
  );
}

describe('useDialogA11y', () => {
  it('focuses the first field and closes on Escape', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);

    expect(document.activeElement).toBe(screen.getByLabelText('Champ'));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('wraps Tab from the last control to the first', () => {
    render(<Harness onClose={vi.fn()} />);
    const first = screen.getByRole('button', { name: 'Premier' });
    const last = screen.getByRole('button', { name: 'Dernier' });

    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
  });

  it('can bind by selector and derives the accessible name from the heading', () => {
    function SelectorHarness({ onClose }: { onClose: () => void }) {
      useDialogA11y<HTMLDivElement>(true, onClose, '[data-dialog="selector-test"]');
      return (
        <div data-dialog="selector-test">
          <h3>Dialogue par sélecteur</h3>
          <input aria-label="Champ sélecteur" />
        </div>
      );
    }

    const onClose = vi.fn();
    render(<SelectorHarness onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: 'Dialogue par sélecteur' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Champ sélecteur'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
