// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PosCenterDock } from './PosCenterDock.js';
import type { PosTotals, SkuCartLine } from './posTypes.js';

const totals = {
  subtotalHT: 1.849,
  tvaRate: 0.19,
  tvaAmount: 0.351,
  fodecAmount: 0,
  otherTaxAmount: 0,
  totalTTC: 2.2,
  rawTotalTTC: 2.2,
  totalDiscount: 0,
  itemCount: 1,
  totalPieces: 1,
  taxLines: [],
  taxBreakdown: []
} as PosTotals;

const line = {
  line_id: 'line-1',
  quantity: 2,
  unit_price: 2.2,
  discount_amount: 0,
  sku: { name: 'Yaourt Délice 1L' }
} as SkuCartLine;

function renderDock(theme: 'lumina' | 'keycap' = 'lumina') {
  const onUpdateQuantity = vi.fn();
  const onUpdatePrice = vi.fn();
  const onUpdateDiscount = vi.fn();
  render(
    <PosCenterDock
      theme={theme}
      shopName="Épicerie Jazira"
      session={null}
      offlineReady
      offline={false}
      pendingSync={0}
      reviewSync={0}
      documentType="TICKET"
      onDocumentTypeChange={vi.fn()}
      cart={[line]}
      totals={totals}
      activeLineId="line-1"
      canCheckout
      checkoutBusy={false}
      heldCount={0}
      optionsOpen={false}
      onUpdateQuantity={onUpdateQuantity}
      onUpdatePrice={onUpdatePrice}
      onUpdateDiscount={onUpdateDiscount}
      onCheckout={vi.fn()}
      onFastCash={vi.fn()}
      onOpenHeld={vi.fn()}
      onOpenRegister={vi.fn()}
      onOpenTools={vi.fn()}
      onSelectTheme={vi.fn()}
      onToggleOptions={vi.fn()}
      onOpenDiscount={vi.fn()}
    />
  );
  return { onUpdateQuantity, onUpdatePrice, onUpdateDiscount };
}

describe('PosCenterDock', () => {
  it('applies the active line quantity from the keypad', () => {
    const { onUpdateQuantity } = renderDock();
    expect(screen.getByText('2.200 DT')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^3$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Valider la quantité' }));
    expect(onUpdateQuantity).toHaveBeenCalledWith('line-1', 3);
  });

  it('edits the active line total from the amount mode', () => {
    const { onUpdatePrice } = renderDock();
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode du pavé numérique' })).getByRole('button', { name: 'Montant' }));
    fireEvent.click(screen.getByRole('button', { name: /^1$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^0$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^0$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Valider le montant' }));
    expect(onUpdatePrice).toHaveBeenCalledWith('line-1', 50);
  });

  it('edits the active line discount from the remise mode', () => {
    const { onUpdateDiscount } = renderDock();
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode du pavé numérique' })).getByRole('button', { name: 'Remise' }));
    fireEvent.click(screen.getByRole('button', { name: /^1$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Valider la remise' }));
    expect(onUpdateDiscount).toHaveBeenCalledWith('line-1', 1);
  });

  it('renders the Keycap shop/offline header and inverse dock', () => {
    renderDock('keycap');
    expect(screen.getByText(/Épicerie Jazira/)).toBeTruthy();
    expect(screen.getByText('Hors-ligne prêt')).toBeTruthy();
    expect(screen.getByLabelText('Totaux et pavé de saisie').getAttribute('data-pos-inverse')).toBe('true');
  });
});
