// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PosCouponDialog } from './PosCouponDialog.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderDialog(overrides: Partial<React.ComponentProps<typeof PosCouponDialog>> = {}) {
  const onApply = vi.fn();
  const onClose = vi.fn();
  render(
    <PosCouponDialog
      isOpen
      onClose={onClose}
      subtotal={100}
      applied={null}
      offline={false}
      onApply={onApply}
      onRemove={vi.fn()}
      {...overrides}
    />
  );
  return { onApply, onClose };
}

describe('PosCouponDialog', () => {
  it('validates a code on the server before applying it', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        valid: true,
        code: 'SAVE10',
        name: 'Dix pour cent',
        discount: 10
      })
    }) as Response);
    vi.stubGlobal('fetch', fetchMock);
    const { onApply, onClose } = renderDialog();

    fireEvent.change(screen.getByRole('textbox', { name: 'Code promotionnel' }), { target: { value: 'save10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));

    await waitFor(() => expect(onApply).toHaveBeenCalledWith({
      code: 'SAVE10',
      name: 'Dix pour cent',
      discount: 10,
      base: 100
    }));
    expect(fetchMock).toHaveBeenCalledWith('/api/promotions/validate', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ code: 'SAVE10', subtotal: 100 })
    }));
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the server refusal and does not apply the code', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Ce code promotionnel est expiré.', code: 'PROMOTION_EXPIRED' })
    }) as Response));
    const { onApply } = renderDialog();

    fireEvent.change(screen.getByRole('textbox', { name: 'Code promotionnel' }), { target: { value: 'OLD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('expiré'));
    expect(onApply).not.toHaveBeenCalled();
  });

  it('refuses to apply a code offline and can remove an applied one', () => {
    const onRemove = vi.fn();
    renderDialog({
      offline: true,
      applied: { code: 'SAVE10', name: null, discount: 10, base: 100 },
      onRemove
    });

    expect((screen.getByRole('button', { name: 'Appliquer' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Hors-ligne/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retirer le code' }));
    expect(onRemove).toHaveBeenCalled();
  });
});
