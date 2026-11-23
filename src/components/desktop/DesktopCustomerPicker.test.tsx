// @vitest-environment jsdom
import React, { createRef } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DesktopCustomerPicker } from './DesktopCustomerPicker.js';
import type { Customer } from '../../types/index.js';

const customers: Customer[] = [
  { id: 'c1', name: 'Ahmed', type: 'RETAIL', reseller_discount_percent: 0, wallet_balance: 0, total_debt: 0 },
  { id: 'c2', name: 'Boutique Emir', type: 'WHOLESALE', reseller_discount_percent: 0, wallet_balance: 0, total_debt: 0 }
];

function renderPicker(overrides: Partial<React.ComponentProps<typeof DesktopCustomerPicker>> = {}) {
  const handlers = {
    onSelectCustomer: vi.fn(),
    onCloseDropdown: vi.fn(),
    onOpenDropdown: vi.fn(),
    onSearchTermChange: vi.fn(),
    onCreateCustomer: vi.fn(),
    onClearCustomer: vi.fn()
  };

  render(
    <DesktopCustomerPicker
      selectedCustomer={null}
      onClearCustomer={handlers.onClearCustomer}
      customerDropdownRef={createRef<HTMLDivElement>()}
      customerSearchInputRef={createRef<HTMLInputElement>()}
      customerSearchTerm=""
      onSearchTermChange={handlers.onSearchTermChange}
      isDropdownOpen={true}
      onOpenDropdown={handlers.onOpenDropdown}
      onCloseDropdown={handlers.onCloseDropdown}
      onSelectCustomer={handlers.onSelectCustomer}
      filteredCustomers={customers}
      onCreateCustomer={handlers.onCreateCustomer}
      {...overrides}
    />
  );

  return handlers;
}

describe('DesktopCustomerPicker keyboard navigation', () => {
  it('selects the highlighted customer with Enter', () => {
    const handlers = renderPicker();
    const input = screen.getByRole('combobox');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(handlers.onSelectCustomer).toHaveBeenCalledWith(customers[1]);
  });

  it('wraps ArrowUp and closes with Escape', () => {
    const handlers = renderPicker();
    const input = screen.getByRole('combobox');

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(screen.getByRole('option', { name: /Boutique Emir/i }).getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(handlers.onCloseDropdown).toHaveBeenCalledTimes(1);
  });
});
