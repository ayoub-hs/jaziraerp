// @vitest-environment jsdom
import React, { createRef } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DesktopCatalog } from './DesktopCatalog.js';
import type { PosCapabilities } from '../../hooks/pos/usePosCapabilities.js';

const allCapabilities: PosCapabilities = {
  bookshop: true,
  manufacturing: true,
  reseller: true,
  commercialPaper: true
};

function renderCatalog(
  overrides: Partial<React.ComponentProps<typeof DesktopCatalog>> = {},
  capabilities: PosCapabilities = allCapabilities
) {
  const handlers = {
    onOpenCamera: vi.fn(),
    onOpenPriceLookup: vi.fn(),
    onOpenCopies: vi.fn(),
    onOpenPacks: vi.fn(),
    onOpenQuickAdd: vi.fn(),
    onOpenRefunds: vi.fn(),
    onOpenHardware: vi.fn()
  };

  render(
    <DesktopCatalog
      searchInputRef={createRef<HTMLInputElement>()}
      searchQuery=""
      onSearchChange={vi.fn()}
      onSearchKeyDown={vi.fn()}
      scannerHardwareConnected={false}
      isScannerPaused={false}
      showImages={false}
      onToggleImages={vi.fn()}
      capabilities={capabilities}
      onOpenCamera={handlers.onOpenCamera}
      onOpenPriceLookup={handlers.onOpenPriceLookup}
      onOpenCopies={handlers.onOpenCopies}
      onOpenPacks={handlers.onOpenPacks}
      onOpenQuickAdd={handlers.onOpenQuickAdd}
      onOpenRefunds={handlers.onOpenRefunds}
      onOpenHardware={handlers.onOpenHardware}
      onRefreshData={vi.fn()}
      categories={['ALL']}
      selectedCategory="ALL"
      onSelectCategory={vi.fn()}
      familyGroups={[]}
      onSelectFamily={vi.fn()}
      {...overrides}
    />
  );

  return handlers;
}

describe('DesktopCatalog toolbar', () => {
  it('keeps search, quick-add and the Outils trigger visible, with secondary actions collapsed', () => {
    renderCatalog();

    expect(screen.getByPlaceholderText(/Rechercher ou scanner/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Ajout rapide/i })).toBeTruthy();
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
    expect(screen.getByRole('menuitem', { name: /Périphériques/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('menuitem', { name: /Retours & remboursements/ }));
    expect(handlers.onOpenRefunds).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menuitem', { name: /Retours/ })).toBeNull();
  });

  it('omits bookshop copies but keeps core packs when the module is off', () => {
    renderCatalog({}, { ...allCapabilities, bookshop: false });

    fireEvent.click(screen.getByRole('button', { name: /Outils/ }));

    expect(screen.queryByRole('menuitem', { name: /Copies & tirages/ })).toBeNull();
    expect(screen.getByRole('menuitem', { name: /Packs & lots/ })).toBeTruthy();
  });
});
