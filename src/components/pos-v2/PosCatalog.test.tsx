// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PosCatalog } from './PosCatalog.js';
import { normalizePosCatalogue, POS_FAVORITES_CATEGORY } from './posCatalog.js';

const models = Array.from({ length: 150 }, (_, index) => ({
  id: `prod-${index}`,
  name: `Produit ${index}`,
  category_name: 'Catégorie',
  item_type: 'SIMPLE',
  active: 1,
  skus: [{
    id: `sku-${index}`,
    code: `SKU-${index}`,
    name: `Produit ${index}`,
    base_uom: 'pc',
    retail_price: 5,
    wholesale_price: 4,
    stock_quantity: 10,
    is_sellable: 1,
    track_stock: 1,
    active: 1,
    uoms: [{ id: `uom-${index}`, uom: 'pc', factor_to_base: 1, use_for_sale: 1 }],
    barcodes: [{ barcode: `619000${String(index).padStart(6, '0')}`, sku_uom_id: `uom-${index}`, is_primary: 1 }]
  }]
}));

function renderCatalog(
  groups: any[],
  overrides: Partial<React.ComponentProps<typeof PosCatalog>> = {}
) {
  return render(
    <PosCatalog
      groups={groups}
      search=""
      onSearchChange={vi.fn()}
      onSearchKeyDown={vi.fn()}
      searchRef={{ current: null }}
      categories={['Catégorie']}
      selectedCategory="ALL"
      onSelectCategory={vi.fn()}
      onOpenProduct={vi.fn()}
      onOpenCamera={vi.fn()}
      onOpenQuickAdd={vi.fn()}
      onOpenLookup={vi.fn()}
      customer={null}
      offline={false}
      remaining={50}
      onShowMore={vi.fn()}
      {...overrides}
    />
  );
}

describe('PosCatalog DOM budget', () => {
  beforeEach(() => cleanup());
  afterEach(() => cleanup());

  it('renders at most 100 product cards and exposes Voir plus', () => {
    const groups = normalizePosCatalogue(models);
    renderCatalog(groups.slice(0, 100));
    expect(screen.getAllByTestId('pos-product-card')).toHaveLength(100);
    expect(screen.getByRole('button', { name: /Voir plus de produits/ })).toBeTruthy();
  });

  it('renders the list view and switches the catalogue view', () => {
    const groups = normalizePosCatalogue(models.slice(0, 2));
    const onViewChange = vi.fn();
    renderCatalog(groups, { view: 'list', onViewChange });

    expect(screen.getAllByTestId('pos-product-row')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Vue cartes' }));
    expect(onViewChange).toHaveBeenCalledWith('cards');
    fireEvent.click(screen.getByRole('button', { name: 'Vue liste' }));
    expect(onViewChange).toHaveBeenCalledWith('list');
  });

  it('places Favoris after Tout and selects the favorites filter', () => {
    const groups = normalizePosCatalogue(models.slice(0, 2));
    const onSelectCategory = vi.fn();
    renderCatalog(groups, { onSelectCategory });

    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Tout', 'Favoris', 'Catégorie']);
    fireEvent.click(screen.getByTestId('pos-favorites-tab'));
    expect(onSelectCategory).toHaveBeenCalledWith(POS_FAVORITES_CATEGORY);
  });

  it('explains how the empty Favoris tab fills and offers the full catalogue', () => {
    const onSelectCategory = vi.fn();
    renderCatalog([], { selectedCategory: POS_FAVORITES_CATEGORY, onSelectCategory });

    expect(screen.getByText(/Aucun favori pour l’instant/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Voir tout le catalogue' }));
    expect(onSelectCategory).toHaveBeenCalledWith('ALL');
  });

  it('clears a global search from the no-results state', () => {
    const onSearchChange = vi.fn();
    renderCatalog([], { search: 'introuvable', onSearchChange });

    expect(screen.getByText(/Recherche dans tout le catalogue/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Effacer la recherche' }));
    expect(onSearchChange).toHaveBeenCalledWith('');
  });

  it('calls onShowMore without rendering the remaining cards', () => {
    const groups = normalizePosCatalogue(models);
    const onShowMore = vi.fn();
    render(
      <PosCatalog
        groups={groups.slice(0, 100)}
        search=""
        onSearchChange={vi.fn()}
        onSearchKeyDown={vi.fn()}
        searchRef={{ current: null }}
        categories={['Catégorie']}
        selectedCategory="ALL"
        onSelectCategory={vi.fn()}
        onOpenProduct={vi.fn()}
        onOpenCamera={vi.fn()}
        onOpenQuickAdd={vi.fn()}
        onOpenLookup={vi.fn()}
        customer={null}
        offline={false}
        remaining={50}
        onShowMore={onShowMore}
      />
    );
    expect(screen.getAllByTestId('pos-product-card')).toHaveLength(100);
    fireEvent.click(screen.getByRole('button', { name: /Voir plus de produits/ }));
    expect(onShowMore).toHaveBeenCalledTimes(1);
  });

  it('renders a safe SKU image and ignores unsafe URLs', () => {
    const withImage = [{
      ...models[0],
      skus: [{ ...models[0].skus[0], image_url: 'https://cdn.example.test/produit.jpg' }]
    }];
    const first = renderCatalog(normalizePosCatalogue(withImage));
    expect(first.container.querySelector('img[src="https://cdn.example.test/produit.jpg"]')).toBeTruthy();
    cleanup();

    const unsafe = [{
      ...models[0],
      skus: [{ ...models[0].skus[0], image_url: 'javascript:alert(1)' }]
    }];
    const second = renderCatalog(normalizePosCatalogue(unsafe));
    expect(second.container.querySelector('img')).toBeNull();
  });
});
