// @vitest-environment jsdom
import { beforeEach, describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { AuthCredentialsModal } from './AuthCredentialsModal.js';

describe('AuthCredentialsModal - Visual Contrast & Setup Inputs', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  it('renders SETUP mode inputs with explicit high-contrast text-slate-950 styling', () => {
    render(
      <AuthCredentialsModal
        isOpen={true}
        mode="SETUP"
        onClose={() => {}}
      />
    );

    // Organization / shop name input
    const shopInput = screen.getByDisplayValue('Mon Entreprise');
    expect(shopInput.className).toContain('text-slate-950');
    expect(shopInput.className).toContain('bg-white');

    // PIN inputs
    const pinInputs = screen.getAllByPlaceholderText('ex. 1234');
    expect(pinInputs).toHaveLength(2);
    for (const input of pinInputs) {
      expect(input.className).toContain('text-slate-950');
      expect(input.className).toContain('bg-white');
    }

    // Password inputs
    const passwordInput = screen.getByPlaceholderText('Au moins 4 caractères');
    expect(passwordInput.className).toContain('text-slate-950');
    expect(passwordInput.className).toContain('bg-white');

    const confirmPasswordInput = screen.getByPlaceholderText('Ressaisir le mot de passe maître');
    expect(confirmPasswordInput.className).toContain('text-slate-950');
    expect(confirmPasswordInput.className).toContain('bg-white');
  });

  it('prefills the configured shop name instead of overwriting it with the fallback', () => {
    localStorage.setItem('aljazira_shop_info', JSON.stringify({
      shop_name: 'Boutique Test',
      modules_configured: '1',
      enabled_modules: '[]'
    }));

    render(
      <AuthCredentialsModal
        isOpen={true}
        mode="SETUP"
        onClose={() => {}}
      />
    );

    expect(screen.getByDisplayValue('Boutique Test')).toBeTruthy();
  });

  it('renders CHANGE mode inputs with explicit high-contrast text-slate-950 styling', () => {
    render(
      <AuthCredentialsModal
        isOpen={true}
        mode="CHANGE"
        onClose={() => {}}
      />
    );

    const secretInput = screen.getByPlaceholderText(/Saisir le PIN ou mot de passe actuel/i);
    expect(secretInput.className).toContain('text-slate-950');
    expect(secretInput.className).toContain('bg-white');

    const newPinInputs = screen.getAllByPlaceholderText('ex. 5678');
    expect(newPinInputs).toHaveLength(2);
    for (const input of newPinInputs) {
      expect(input.className).toContain('text-slate-950');
      expect(input.className).toContain('bg-white');
    }
  });
});
