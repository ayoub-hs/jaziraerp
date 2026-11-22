// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { AppearanceSettingsPanel } from './AppearanceSettingsPanel.js';
import { applyTheme } from '../../../../services/theme.js';

describe('AppearanceSettingsPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: false,
      media: '(prefers-color-scheme: dark)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    })));
    applyTheme('dark');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the three theme options and applies light immediately', () => {
    render(<AppearanceSettingsPanel />);

    expect(screen.getByRole('button', { name: /Sombre/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Clair/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Système/ })).toBeTruthy();
    expect(screen.getByText(/Thème actif/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Clair/ }));

    expect(localStorage.getItem('jazira_theme')).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(screen.getByRole('button', { name: /Clair/ }).getAttribute('aria-pressed')).toBe('true');
  });
});
