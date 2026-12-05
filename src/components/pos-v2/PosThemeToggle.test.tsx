// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PosThemeToggle } from './PosThemeToggle.js';

describe('PosThemeToggle', () => {
  it('shows the current theme and toggles on click', () => {
    const onToggle = vi.fn();
    render(<PosThemeToggle theme="lumina" onToggle={onToggle} />);

    const button = screen.getByRole('button', { name: /Thème de la caisse : Lumina/i });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('reflects the Keycap variant and the next Lumina action', () => {
    const onToggle = vi.fn();
    render(<PosThemeToggle theme="keycap" onToggle={onToggle} variant="menu" />);

    const button = screen.getByRole('button', { name: /Thème de la caisse : Keycap.*Lumina/i });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.textContent).toContain('Keycap');
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
