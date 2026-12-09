// @vitest-environment jsdom
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PosProductPicker } from './PosCatalog.js';
import { normalizePosCatalogue } from './posCatalog.js';

function variableGroup() {
  const values = [
    { size: 'S', color: 'ROUGE', label: 'Tee S / Rouge' },
    { size: 'S', color: 'BLEU', label: 'Tee S / Bleu' },
    { size: 'M', color: 'ROUGE', label: 'Tee M / Rouge' },
    { size: 'M', color: 'BLEU', label: 'Tee M / Bleu' }
  ];
  return normalizePosCatalogue([{
    id: 'model-tee',
    name: 'Tee',
    item_type: 'VARIABLE',
    active: 1,
    options: [
      { code: 'SIZE', name: 'Taille', values: [{ code: 'S', value: 'S' }, { code: 'M', value: 'M' }] },
      { code: 'COLOR', name: 'Couleur', values: [{ code: 'ROUGE', value: 'Rouge' }, { code: 'BLEU', value: 'Bleu' }] }
    ],
    skus: values.map((row, index) => ({
      id: `sku-${index}`,
      code: `TEE-${index}`,
      name: 'Tee',
      variant_label: row.label,
      base_uom: 'pc',
      retail_price: 10 + index,
      wholesale_price: 8,
      stock_quantity: 5,
      is_sellable: 1,
      track_stock: 1,
      active: 1,
      option_values: [
        { option_code: 'SIZE', value_code: row.size, value_label: row.size },
        { option_code: 'COLOR', value_code: row.color, value_label: row.color }
      ],
      uoms: [{ id: `uom-${index}`, uom: 'pc', factor_to_base: 1, use_for_sale: 1 }],
      barcodes: [{ barcode: `61900000000${index}`, sku_uom_id: `uom-${index}`, is_primary: 1 }]
    }))
  }])[0];
}

describe('PosProductPicker variant matrix', () => {
  it('filters the variants by the selected option values', () => {
    render(
      <PosProductPicker
        group={variableGroup()}
        customer={null}
        onClose={vi.fn()}
        onSelect={vi.fn()}
      />
    );

    expect(screen.getByText('Tee S / Rouge')).toBeTruthy();
    expect(screen.getByText('Tee M / Bleu')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'M' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rouge' }));

    expect(screen.getByText('Tee M / Rouge')).toBeTruthy();
    expect(screen.queryByText('Tee S / Rouge')).toBeNull();
    expect(screen.queryByText('Tee M / Bleu')).toBeNull();
  });

  it('adds the matching UoM when a single variant remains', () => {
    const onSelect = vi.fn();
    render(
      <PosProductPicker
        group={variableGroup()}
        customer={null}
        onClose={vi.fn()}
        onSelect={onSelect}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'M' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rouge' }));
    fireEvent.click(screen.getByRole('button', { name: /^pc/ }));

    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sku-2', variant_label: 'Tee M / Rouge' }),
      expect.objectContaining({ uom: 'pc' })
    );
  });
});
