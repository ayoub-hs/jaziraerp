// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PosShortcutsModal } from './PosShortcutsModal.js';

describe('PosShortcutsModal', () => {
  beforeEach(() => cleanup());
  afterEach(() => vi.restoreAllMocks());

  it('lists the implemented POS shortcuts', () => {
    render(<PosShortcutsModal isOpen onClose={() => {}} />);

    expect(screen.getByRole('dialog', { name: 'Raccourcis clavier' })).toBeTruthy();
    expect(screen.getByText('Rechercher ou scanner un article')).toBeTruthy();
    expect(screen.getByText('Choisir un client')).toBeTruthy();
    expect(screen.getByText('Encaissement rapide en espèces exactes')).toBeTruthy();
    expect(screen.getByText('Afficher cette aide')).toBeTruthy();
    expect(screen.getAllByText('Ctrl').length).toBe(2);
  });

  it('closes from the close button and renders nothing when closed', () => {
    const onClose = vi.fn();
    const { rerender } = render(<PosShortcutsModal isOpen onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<PosShortcutsModal isOpen={false} onClose={onClose} />);
    expect(screen.queryByRole('dialog', { name: 'Raccourcis clavier' })).toBeNull();
  });
});
