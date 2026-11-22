// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { useConfirmDelete } from './useConfirmDelete.js';

function Harness({ onConfirm }: { onConfirm: () => Promise<void> | void }) {
  const { confirmDelete, confirmDeleteModal } = useConfirmDelete();
  return (
    <div>
      <button
        type="button"
        onClick={() => confirmDelete({ title: 'Supprimer le type', itemName: 'Bidon 5L', onConfirm })}
      >
        open
      </button>
      {confirmDeleteModal}
    </div>
  );
}

describe('useConfirmDelete', () => {
  afterEach(() => cleanup());

  it('renders the shared dialog and confirms the panel action', async () => {
    const onConfirm = vi.fn(async () => {});
    render(<Harness onConfirm={onConfirm} />);

    fireEvent.click(screen.getByText('open'));
    expect(screen.getByText('Supprimer le type')).toBeTruthy();
    expect(screen.getByText(/Bidon 5L/)).toBeTruthy();

    fireEvent.click(screen.getByText('Supprimer'));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('Supprimer le type')).toBeNull());
  });

  it('closes without calling the action on cancel', () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);

    fireEvent.click(screen.getByText('open'));
    fireEvent.click(screen.getByText('Annuler'));

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByText('Supprimer le type')).toBeNull();
  });
});
