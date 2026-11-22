// @vitest-environment jsdom
import React, { createRef } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DesktopCatalog } from './DesktopCatalog.js';

function renderCatalog(overrides: Partial<React.ComponentProps<typeof DesktopCatalog>> = {}) {
  const handlers = {
    onOpenCamera: vi.fn(),
    onOpenPriceLookup: vi.fn(),
    onOpenCopies: vi.fn(),
    onOpenPacks: vi.fn(),
    onOpenQuickAdd: vi.fn(),
    onOpenRefunds: vi.fn()
  };

  render(
    <DesktopCatalog
      searchInputRef={createRef<HTMLInputElement>()}
      searchQuery=""
      onSearchChange={vi.fn()}
      onSearchKeyDown={vi.fn()}
      scannerHardwareConnected={false}
      isScannerPaused={false}
      simplePosMode={false}
      onToggleSimpleMode={vi.fn()}
      showImages={false}
      onToggleImages={vi.fn()}
      bookshopEnabled={true}
      onOpenCamera={handlers.onOpenCamera}
      onOpenPriceLookup={handlers.onOpenPriceLookup}
      onOpenCopies={handlers.onOpenCopies}
      onOpenPacks={handlers.onOpenPacks}
      onOpenQuickAdd={handlers.onOpenQuickAdd}
      onOpenRefunds={handlers.onOpenRefunds}
      categories={['ALL']}
      selectedCategory="ALL"
      onSelectCategory={vi.fn()}
      familyGroups={[]}
      onSelectFamily={vi.fn()}
      drawerConnected={false}
      printerConnected={false}
      onPopDrawer={vi.fn()}
      onRefreshData={vi.fn()}
      {...overrides}
    />
  );

  return handlers;
}

describe('DesktopCatalog toolbar', () => {
  it('keeps search, quick-add and the Outils trigger visible, with secondary actions collapsed', () => {
    renderCatalog();

    expect(screen.getByPlaceholderText(/Rechercher des produits/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Ajout Rapide/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Outils/ })).toBeTruthy();

    expect(screen.queryByRole('menuitem', { name: /Caméra/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Retours/ })).toBeNull();
  });

  it('opens the Outils menu and triggers the selected secondary action', () => {
    const handlers = renderCatalog();

    fireEvent.click(screen.getByRole('button', { name: /Outils/ }));

    expect(screen.getByRole('menuitem', { name: /Caméra/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Vérifier prix & stock/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Copies & tirages/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Packs & lots/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('menuitem', { name: /Retours & remboursements/ }));
    expect(handlers.onOpenRefunds).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menuitem', { name: /Retours/ })).toBeNull();
  });
});
