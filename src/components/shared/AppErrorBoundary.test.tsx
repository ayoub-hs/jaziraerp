// @vitest-environment jsdom
import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AppErrorBoundary } from './AppErrorBoundary.js';

function Bomb({ explode }: { explode: boolean }) {
  if (explode) throw new Error('boom in view');
  return <div>Écran rétabli</div>;
}

describe('AppErrorBoundary', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders a recoverable French fallback and calls the reload handler', () => {
    const onReload = vi.fn();
    render(
      <AppErrorBoundary onReload={onReload}>
        <Bomb explode />
      </AppErrorBoundary>
    );

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(/erreur/i)).toBeTruthy();
    expect(screen.getByText('boom in view')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /recharger l’application/i }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('retries when the reset key changes', () => {
    const { rerender } = render(
      <AppErrorBoundary resetKey="pos">
        <Bomb explode />
      </AppErrorBoundary>
    );
    expect(screen.getByRole('alert')).toBeTruthy();

    rerender(
      <AppErrorBoundary resetKey="backoffice">
        <Bomb explode={false} />
      </AppErrorBoundary>
    );

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Écran rétabli')).toBeTruthy();
  });
});
