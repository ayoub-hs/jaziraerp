// @vitest-environment jsdom
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PosServiceModal } from './PosServiceModal.js';
import { DEFAULT_SERVICE_PRICES, type ServiceKind } from '../../../shared/servicePricing.js';

const fallbackPrices = DEFAULT_SERVICE_PRICES as Record<ServiceKind, number>;

describe('PosServiceModal', () => {
  it('uses the quantity tier and falls back to the flat price', () => {
    const onAdd = vi.fn();
    render(
      <PosServiceModal
        isOpen
        tiers={[
          { service: 'COPY_BW', min_qty: 1, max_qty: 9, unit_price: 0.1 },
          { service: 'COPY_BW', min_qty: 10, max_qty: null, unit_price: 0.08 }
        ]}
        fallbackPrices={fallbackPrices}
        onAdd={onAdd}
        onClose={() => {}}
      />
    );

    const quantity = screen.getByLabelText('Quantité Photocopie N&B');
    fireEvent.change(quantity, { target: { value: '10' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Ajouter' })[0]);

    expect(onAdd).toHaveBeenCalledWith('Photocopie N&B', 0.08, 10);
  });
});
