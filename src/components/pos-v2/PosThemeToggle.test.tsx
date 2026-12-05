// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PosThemeToggle } from './PosThemeToggle.js';

describe('PosThemeToggle', () => {
  it('opens the picker and selects a palette', () => {
    const onSelect = vi.fn();
    render(<PosThemeToggle theme="lumina" onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: /Thème de la caisse : Lumina/i }));
    const dialog = screen.getByRole('dialog', { name: 'Thème de la caisse' });
    expect(within(dialog).getAllByRole('radio')).toHaveLength(5);
    expect(within(dialog).getByRole('radio', { name: /Lumina/ }).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(within(dialog).getByRole('radio', { name: /Calm/ }));
    expect(onSelect).toHaveBeenCalledWith('calm');
    expect(screen.queryByRole('dialog', { name: 'Thème de la caisse' })).toBeNull();
  });

  it('shows the current palette in the mobile tools variant', () => {
    const onSelect = vi.fn();
    render(<PosThemeToggle theme="keycap" onSelect={onSelect} variant="menu" />);

    const button = screen.getByRole('button', { name: /Thème de la caisse : Keycap/i });
    expect(button.textContent).toContain('Keycap');
    fireEvent.click(button);

    const dialog = screen.getByRole('dialog', { name: 'Thème de la caisse' });
    expect(within(dialog).getByRole('radio', { name: /Keycap/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(dialog).getByRole('radio', { name: /Daylight/ }));
    expect(onSelect).toHaveBeenCalledWith('daylight');
  });
});
