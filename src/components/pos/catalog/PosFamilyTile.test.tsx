// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { PosFamilyTile } from './PosFamilyTile.js';
import type { PosFamilyGroup } from '../../../utils/posCatalog.js';
import type { Product } from '../../../types/index.js';

const products: Product[] = [
  {
    id: 'javel-1',
    family_id: 'fam-javel',
    category: 'cat-detergents',
    name: 'Javel 1L',
    size_label: '1L',
    barcode: '619000000001',
    stock_quantity: 10,
    low_stock_threshold: 3,
    cost_reference: 1,
    retail_price: 2.4,
    wholesale_price: 2,
    active: 1
  },
  {
    id: 'javel-5',
    family_id: 'fam-javel',
    category: 'cat-detergents',
    name: 'Javel 5L',
    size_label: '5L',
    barcode: '619000000005',
    stock_quantity: 2,
    low_stock_threshold: 3,
    cost_reference: 1,
    retail_price: 10,
    wholesale_price: 8,
    active: 1
  }
];

const group: PosFamilyGroup = {
  familyKey: 'fam-javel',
  familyName: 'Eau de Javel',
  category: 'cat-detergents',
  minPrice: 2.4,
  totalStock: 12,
  hasLowStock: true,
  products
};

describe('PosFamilyTile', () => {
  it('renders a photo-off desktop card without category or PLU metadata', () => {
    const onSelect = vi.fn();
    render(<PosFamilyTile group={group} variant="desktop" showImages={false} onSelect={onSelect} />);

    expect(screen.getByText('Eau de Javel')).toBeTruthy();
    expect(screen.getByText('2 tailles')).toBeTruthy();
    expect(screen.getByText(/dès/)).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.queryByText(/cat-detergents/i)).toBeNull();
    expect(screen.queryByText(/PLU/i)).toBeNull();
    expect(screen.getByText('Eau de Javel').className).toContain('min-h-[2.75em]');

    fireEvent.click(screen.getByText('Eau de Javel'));
    expect(onSelect).toHaveBeenCalledWith(group);

    fireEvent.keyDown(screen.getByRole('button', { name: /Ajouter Eau de Javel/i }), { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('keeps the image card clean with stock top-right and the family size beside +', () => {
    const onSelect = vi.fn();
    render(<PosFamilyTile group={group} variant="desktop" showImages={true} onSelect={onSelect} />);

    expect(screen.getByText('Eau de Javel')).toBeTruthy();
    expect(screen.getByText('2 tailles')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.queryByText(/cat-detergents/i)).toBeNull();
    expect(screen.queryByText(/PLU/i)).toBeNull();
    expect(document.querySelector('.product-card')?.className).toContain('product-card');
  });

  it('renders the compact mobile card with the same information', () => {
    const onSelect = vi.fn();
    render(<PosFamilyTile group={group} variant="mobile" showImages={false} onSelect={onSelect} />);

    expect(screen.getByText('Eau de Javel')).toBeTruthy();
    expect(screen.getByText('2 tailles')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.queryByText(/cat-detergents/i)).toBeNull();
    expect(screen.getByRole('button')).toBeTruthy();

    fireEvent.click(screen.getByRole('button'));
    expect(onSelect).toHaveBeenCalledWith(group);
  });
});
