// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QuickCopyModal } from './QuickCopyModal';
import { SchoolBundleModal } from './SchoolBundleModal';
import type { CartItem, Product } from '../../types';

describe('Librairie & Services UI Modals', () => {
  describe('QuickCopyModal', () => {
    it('calculates totals correctly with page presets and recto-verso, then adds to cart', () => {
      const onAddItem = vi.fn();
      const onClose = vi.fn();

      render(
        <QuickCopyModal
          isOpen={true}
          onClose={onClose}
          onAddItem={onAddItem}
        />
      );

      // Verify modal title
      expect(screen.getByText('Comptoir Photocopie & Impression')).toBeDefined();

      // Default preset is Photocopie N&B A4 (0.100 DT)
      expect(screen.getAllByText(/0\.100 DT/).length).toBeGreaterThanOrEqual(1);

      // Click +10 preset
      const plus10Btn = screen.getByText('+10');
      fireEvent.click(plus10Btn);

      // 10 pages * 0.100 DT = 1.000 DT
      expect(screen.getAllByText(/1\.000 DT/).length).toBeGreaterThanOrEqual(1);

      // Toggle Recto-Verso
      const rectoVersoBtn = screen.getByText('Impression Recto-Verso');
      fireEvent.click(rectoVersoBtn);

      // 10 sheets * 2 = 20 pages * 0.100 DT = 2.000 DT
      expect(screen.getAllByText(/2\.000 DT/).length).toBeGreaterThanOrEqual(1);

      // Switch preset to "Photocopie Couleur A4" (0.500 DT)
      const colorCopyBtn = screen.getByText('Photocopie Couleur A4');
      fireEvent.click(colorCopyBtn);

      // 20 pages * 0.500 DT = 10.000 DT
      expect(screen.getAllByText(/10\.000 DT/).length).toBeGreaterThanOrEqual(1);

      // Submit
      const submitBtn = screen.getByText(/Ajouter au Ticket/i);
      fireEvent.click(submitBtn);

      expect(onAddItem).toHaveBeenCalledTimes(1);
      const addedItem: CartItem = onAddItem.mock.calls[0][0];
      expect(addedItem.name).toContain('Photocopie Couleur A4');
      expect(addedItem.name).toContain('Recto-Verso');
      expect(addedItem.quantity).toBe(20);
      expect(addedItem.unit_price).toBe(0.500);
      expect(addedItem.is_quick_add).toBe(true);
      expect(onClose).toHaveBeenCalled();
    });
  });

  describe('SchoolBundleModal', () => {
    const mockProducts: Product[] = [
      {
        id: 'prod-cahier',
        name: 'Cahier 24x32 96p',
        family_id: 'fam-1',
        category: 'Fournitures Scolaires',
        stock_quantity: 40,
        low_stock_threshold: 5,
        cost_reference: 2.000,
        retail_price: 3.500,
        wholesale_price: 3.000,
        active: 1
      },
      {
        id: 'prod-stylo',
        name: 'Stylo Bille Bleu',
        family_id: 'fam-1',
        category: 'Fournitures Scolaires',
        stock_quantity: 100,
        low_stock_threshold: 10,
        cost_reference: 0.300,
        retail_price: 0.600,
        wholesale_price: 0.450,
        active: 1
      }
    ];

    it('loads bundles, shows item breakdown, and expands items into cart', async () => {
      const mockBundles = [
        {
          id: 'bundle-bac',
          name: 'Pack Rentrée Lycée',
          description: 'Cahiers et stylos de base',
          price: 15.000,
          calculated_total: 15.800,
          active: 1,
          created_at: new Date().toISOString(),
          items: [
            {
              id: 'bi-1',
              bundle_id: 'bundle-bac',
              product_id: 'prod-cahier',
              quantity: 4,
              product_name: 'Cahier 24x32 96p',
              retail_price: 3.500
            },
            {
              id: 'bi-2',
              bundle_id: 'bundle-bac',
              product_id: 'prod-stylo',
              quantity: 3,
              product_name: 'Stylo Bille Bleu',
              retail_price: 0.600
            }
          ]
        }
      ];

      // Mock fetch
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
        if (String(url).includes('/api/bundles')) {
          return {
            ok: true,
            json: async () => mockBundles
          } as any;
        }
        return { ok: false } as any;
      });

      const onAddCartItems = vi.fn();
      const onClose = vi.fn();

      render(
        <SchoolBundleModal
          isOpen={true}
          onClose={onClose}
          products={mockProducts}
          onAddCartItems={onAddCartItems}
        />
      );

      // Wait for fetch resolution
      const bundleCards = await screen.findAllByText('Pack Rentrée Lycée');
      expect(bundleCards.length).toBeGreaterThanOrEqual(1);

      // Check item quantities rendered
      expect(screen.getByText('4x')).toBeDefined();
      expect(screen.getByText('3x')).toBeDefined();

      // Click "Ajouter le Pack au Panier"
      const addBtn = screen.getByText(/Ajouter le Pack au Panier/i);
      fireEvent.click(addBtn);

      expect(onAddCartItems).toHaveBeenCalledTimes(1);
      const addedItems: CartItem[] = onAddCartItems.mock.calls[0][0];
      expect(addedItems).toHaveLength(2);
      expect(addedItems[0].product_id).toBe('prod-cahier');
      expect(addedItems[0].quantity).toBe(4);
      expect(addedItems[1].product_id).toBe('prod-stylo');
      expect(addedItems[1].quantity).toBe(3);
      expect(onClose).toHaveBeenCalled();
    });
  });
});
