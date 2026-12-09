// @vitest-environment jsdom
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PosUomPrompt } from './PosUomPrompt.js';

const prompt = {
  match: {
    group: { id: 'model-1', name: 'Savon', skus: [] },
    sku: { id: 'sku-1', name: 'Savon 1L' },
    uom: { id: 'uom-carton', uom: 'Carton de 12', factor_to_base: 12 },
    barcode: '619000000012'
  },
  quantity: 2,
  existingUom: { id: 'uom-base', uom: 'pièce', factor_to_base: 1 }
} as any;

describe('PosUomPrompt', () => {
  it('explains the pack/unit conflict and adds a separate line', () => {
    const onAddSeparate = vi.fn();
    render(<PosUomPrompt prompt={prompt} onAddSeparate={onAddSeparate} onCancel={vi.fn()} />);

    expect(screen.getByText('Conditionnement différent')).toBeTruthy();
    expect(screen.getByText(/déjà au panier en/)).toBeTruthy();
    expect(screen.getAllByText(/Carton de 12/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/× 12/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Ajouter 2 × Carton de 12/ }));
    expect(onAddSeparate).toHaveBeenCalledTimes(1);
  });

  it('cancels without adding anything', () => {
    const onCancel = vi.fn();
    render(<PosUomPrompt prompt={prompt} onAddSeparate={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
