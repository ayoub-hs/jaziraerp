// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PosCenterDock } from './PosCenterDock.js';
import type { PosCustomer, PosTotals, PosUom, SkuCartLine } from './posTypes.js';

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

const baseUom: PosUom = {
  id: 'pc',
  uom: 'pc',
  factor_to_base: 1,
  use_for_sale: 1,
  retail_price_override: null,
  wholesale_price_override: null,
  barcodes: []
};

const cartonUom: PosUom = {
  ...baseUom,
  id: 'carton-6',
  uom: 'Carton',
  factor_to_base: 6
};

const line = {
  line_id: 'line-1',
  quantity: 2,
  unit_price: 2.2,
  discount_amount: 0,
  sku: { name: 'Yaourt Délice 1L' }
} as SkuCartLine;

const editableLine = {
  ...line,
  sku: {
    id: 'sku-1',
    name: 'Eau de Javel 5L',
    code: '619100000002',
    base_uom: 'pc',
    uoms: [baseUom, cartonUom],
    track_stock: 1,
    stock_quantity: 105,
    stock_libre_quantity: 105,
    stock_invoice_quantity: 0
  },
  uom: baseUom,
  qty_base: 2,
  catalog_unit_price: 2.2,
  price_source: 'RETAIL',
  overridden: false,
  loan_container: false,
  container_type_id: 'ct-1'
} as SkuCartLine;

const customer = { id: 'customer-1', name: 'Mme Amel Trabelsi' } as PosCustomer;
const proCustomer = {
  id: 'customer-2',
  name: 'Hôtel Les Jasmins',
  type: 'WHOLESALE',
  matricule_fiscal: '1489203A/P/M/000',
  wallet_balance: 0,
  total_debt: 100,
  credit_limit: 500
} as PosCustomer;

function renderDock(
  theme: 'lumina' | 'keycap' = 'lumina',
  options: { cart?: SkuCartLine[]; customer?: PosCustomer | null; documentType?: 'TICKET' | 'FACTURE'; totals?: PosTotals; stockOriginEnabled?: boolean; stockError?: string | null; vatRetentionAmount?: number } = {}
) {
  const onUpdateQuantity = vi.fn();
  const onUpdatePrice = vi.fn();
  const onUpdateDiscount = vi.fn();
  const onSaleDiscountChange = vi.fn();
  render(
    <PosCenterDock
      theme={theme}
      shopName="Épicerie Jazira"
      session={null}
      offlineReady
      offline={false}
      pendingSync={0}
      reviewSync={0}
      documentType={options.documentType ?? 'TICKET'}
      onDocumentTypeChange={vi.fn()}
      heldCount={0}
      onOpenHeld={vi.fn()}
      saleDiscountInput=""
      onSaleDiscountChange={onSaleDiscountChange}
      cart={options.cart ?? [line]}
      totals={options.totals ?? totals}
      activeLineId="line-1"
      onOpenCustomer={vi.fn()}
      optionsContent={null}
      customer={options.customer ?? null}
      priceApprovalEnabled={false}
      stockOriginEnabled={options.stockOriginEnabled ?? false}
      stockError={options.stockError ?? null}
      vatRetentionAmount={options.vatRetentionAmount ?? 0}
      vatRetentionRate={25}
      canCheckout
      checkoutBusy={false}
      onUpdateQuantity={onUpdateQuantity}
      onUpdatePrice={onUpdatePrice}
      onUpdateDiscount={onUpdateDiscount}
      onCheckout={vi.fn()}
      onFastCash={vi.fn()}
      onOpenRegister={vi.fn()}
      onOpenTools={vi.fn()}
      onSelectTheme={vi.fn()}
    />
  );
  return {
    onUpdateQuantity,
    onUpdatePrice,
    onUpdateDiscount,
    onSaleDiscountChange
  };
}

describe('PosCenterDock', () => {
  it('focuses the quantity keypad and applies the active line quantity', () => {
    const { onUpdateQuantity } = renderDock();
    const modes = within(screen.getByRole('group', { name: 'Mode du pavé numérique' })).getAllByRole('button');
    expect(modes.map(button => button.textContent)).toEqual(['Quantité', 'Prix', 'Remise']);
    expect(modes[0].getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('2.200 DT')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^3$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Valider la quantité' }));
    expect(onUpdateQuantity).toHaveBeenCalledWith('line-1', 3);
  });

  it('T7: refuses the decimal point on a piece line keypad, allows it on a kg line', () => {
    const { onUpdateQuantity } = renderDock('lumina', { cart: [editableLine] });
    fireEvent.click(screen.getByRole('button', { name: /^0$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^\.$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^5$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Valider la quantité' }));
    // The dot was refused, so the buffer stayed an integer quantity.
    expect(onUpdateQuantity).toHaveBeenCalledWith('line-1', 5);
  });

  it('T7: accepts fractional keypad quantities on a kg line', () => {
    const kgLine = {
      ...editableLine,
      sku: { ...editableLine.sku, base_uom: 'kg' },
      uom: { ...baseUom, id: 'kg', uom: 'kg' }
    } as unknown as SkuCartLine;
    const { onUpdateQuantity } = renderDock('lumina', { cart: [kgLine] });
    fireEvent.click(screen.getByRole('button', { name: /^0$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^\.$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^5$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Valider la quantité' }));
    expect(onUpdateQuantity).toHaveBeenCalledWith('line-1', 0.5);
  });

  it('edits the active line unit price from the price mode', () => {
    const { onUpdatePrice } = renderDock();
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode du pavé numérique' })).getByRole('button', { name: 'Prix' }));
    fireEvent.click(screen.getByRole('button', { name: /^1$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^0$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^0$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Valider le prix' }));
    expect(onUpdatePrice).toHaveBeenCalledWith('line-1', 100);
  });

  it('edits the active line discount from the remise mode', () => {
    const { onUpdateDiscount } = renderDock();
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode du pavé numérique' })).getByRole('button', { name: 'Remise' }));
    fireEvent.click(screen.getByRole('button', { name: /^1$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Valider la remise' }));
    expect(onUpdateDiscount).toHaveBeenCalledWith('line-1', 1);
  });

  it('converts a line discount percent to TND before applying it', () => {
    const { onUpdateDiscount } = renderDock();
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode du pavé numérique' })).getByRole('button', { name: 'Remise' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remise en %' }));
    fireEvent.click(screen.getByRole('button', { name: /^1$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^0$/ }));
    expect(screen.getByText(/Remise ligne \(%\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Valider la remise' }));
    // 2 × 2.200 DT = 4.400 DT; 10% = 0.440 DT.
    expect(onUpdateDiscount).toHaveBeenCalledWith('line-1', 0.44);
  });

  it('shows the active line and validates a unit price from the permanent editor', () => {
    const { onUpdatePrice } = renderDock('lumina', {
      cart: [editableLine]
    });
    expect(screen.getByLabelText('Ligne active')).toBeTruthy();
    expect(screen.getByText('Eau de Javel 5L')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('group', { name: 'Mode du pavé numérique' })).getByRole('button', { name: 'Prix' }));
    fireEvent.click(screen.getByRole('button', { name: /^5$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Valider le prix' }));
    expect(onUpdatePrice).toHaveBeenCalledWith('line-1', 5);
  });

  it('opens the held carts, switches the document and commits the global discount', () => {
    const { onSaleDiscountChange } = renderDock();
    fireEvent.click(screen.getByRole('button', { name: /^Attente/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Facture' }));
    fireEvent.click(screen.getByTestId('pos-global-discount'));
    fireEvent.change(screen.getByLabelText('Remise globale'), { target: { value: '0.2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }));
    expect(onSaleDiscountChange).toHaveBeenCalledWith('0.2');
  });

  it('converts a global discount percent to TND before committing it', () => {
    const { onSaleDiscountChange } = renderDock();
    fireEvent.click(screen.getByTestId('pos-global-discount'));
    fireEvent.click(within(screen.getByRole('group', { name: 'Unité de remise' })).getByRole('button', { name: '%' }));
    fireEvent.change(screen.getByLabelText('Remise globale'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }));
    // One line: 2 × 2.200 DT = 4.400 DT; 10% = 0.440 DT.
    expect(onSaleDiscountChange).toHaveBeenCalledWith('0.440');
  });

  it('shows the B2B customer and the facture timbre/stock summary', () => {
    const factureTotals = {
      ...totals,
      timbreAmount: 1,
      totalDue: 3.2,
      amountToCollect: 3.2
    } as PosTotals;
    renderDock('lumina', {
      documentType: 'FACTURE',
      customer: proCustomer,
      totals: factureTotals,
      stockOriginEnabled: true,
      cart: [editableLine],
      vatRetentionAmount: 0.55
    });

    expect(screen.getByText(/Total facture TTC/i)).toBeTruthy();
    expect(screen.getByText('B2B')).toBeTruthy();
    expect(screen.getByText(/Timbre/)).toBeTruthy();
    expect(screen.getByText(/Net à payer/i)).toBeTruthy();
    expect(screen.getByText(/TVA retenue 25%/i)).toBeTruthy();
    expect(screen.getByText(/Stock facturé/i)).toBeTruthy();
    expect(screen.getAllByText(/Tarif Gros/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Plafond/i)).toBeTruthy();
    expect(screen.getByText(/MF/)).toBeTruthy();
  });

  it('explains why a facture cannot be checked out when stock facturé is short', () => {
    renderDock('lumina', {
      documentType: 'FACTURE',
      customer: proCustomer,
      stockOriginEnabled: true,
      cart: [editableLine],
      stockError: 'Stock facturé insuffisant pour Eau de Javel 5L : 0.000 disponible(s), 2.000 demandé(s).'
    });

    expect(screen.getByRole('alert').textContent).toMatch(/Stock facturé insuffisant/);
  });

  it('renders the Keycap shop/offline header and inverse dock', () => {
    renderDock('keycap');
    expect(screen.getByText(/Épicerie Jazira/)).toBeTruthy();
    expect(screen.getByText('Hors-ligne prêt')).toBeTruthy();
    expect(screen.getByLabelText('Totaux et pavé de saisie').getAttribute('data-pos-inverse')).toBe('true');
  });
});
