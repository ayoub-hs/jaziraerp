import { useState } from 'react';
import { ConfirmDeleteModal } from '../components/backoffice/ConfirmDeleteModal.js';

export interface ConfirmDeleteOptions {
  title: string;
  itemName: string;
  message?: string;
  onConfirm: () => Promise<void> | void;
}

interface ConfirmDeleteState extends ConfirmDeleteOptions {
  isOpen: boolean;
}

const CLOSED_STATE: ConfirmDeleteState = {
  isOpen: false,
  title: '',
  itemName: '',
  onConfirm: () => {}
};

/**
 * One delete-confirmation dialog for every back-office panel. Panels own their
 * delete behaviour; this hook only owns the modal state, so extracting a panel
 * no longer requires copying the parent's dialog.
 */
export function useConfirmDelete() {
  const [state, setState] = useState<ConfirmDeleteState>(CLOSED_STATE);

  const confirmDelete = (options: ConfirmDeleteOptions) => {
    setState({ ...options, isOpen: true });
  };

  const confirmDeleteModal = (
    <ConfirmDeleteModal
      isOpen={state.isOpen}
      onClose={() => setState(prev => ({ ...prev, isOpen: false }))}
      onConfirm={state.onConfirm}
      title={state.title}
      itemName={state.itemName}
      message={state.message}
    />
  );

  return { confirmDelete, confirmDeleteModal };
}
