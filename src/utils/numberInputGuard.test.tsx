// @vitest-environment jsdom
import React, { useState } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { installNumberInputGuards } from './numberInputGuard';

let uninstall: (() => void) | undefined;

afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  cleanup();
});

const StringStateField: React.FC = () => {
  const [v, setV] = useState('0');
  return (
    <>
      <input aria-label="champ" type="number" value={v} onChange={e => setV(e.target.value)} />
      <span data-testid="state">{v}</span>
    </>
  );
};

describe('installNumberInputGuards', () => {
  it('turns a typed "05" into "5" and React state receives "5"', () => {
    uninstall = installNumberInputGuards();
    render(<StringStateField />);
    const input = screen.getByLabelText('champ') as HTMLInputElement;
    fireEvent.input(input, { target: { value: '05' } });
    expect(input.value).toBe('5');
    expect(screen.getByTestId('state').textContent).toBe('5');
  });

  it('leaves 0.5 and an emptied field untouched', () => {
    uninstall = installNumberInputGuards();
    render(<StringStateField />);
    const input = screen.getByLabelText('champ') as HTMLInputElement;
    fireEvent.input(input, { target: { value: '0.5' } });
    expect(input.value).toBe('0.5');
    fireEvent.input(input, { target: { value: '' } });
    expect(input.value).toBe('');
    expect(screen.getByTestId('state').textContent).toBe('');
  });

  it('does not touch text inputs', () => {
    uninstall = installNumberInputGuards();
    render(<input aria-label="texte" type="text" defaultValue="" />);
    const input = screen.getByLabelText('texte') as HTMLInputElement;
    fireEvent.input(input, { target: { value: '007' } });
    expect(input.value).toBe('007');
  });

  it('selects the content of a number input on focus', () => {
    uninstall = installNumberInputGuards();
    render(<input aria-label="champ" type="number" defaultValue="0" />);
    const input = screen.getByLabelText('champ') as HTMLInputElement;
    let selected = 0;
    input.select = () => {
      selected += 1;
    };
    input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(selected).toBe(1);
  });

  it('stops acting once uninstalled', () => {
    installNumberInputGuards()();
    render(<StringStateField />);
    const input = screen.getByLabelText('champ') as HTMLInputElement;
    fireEvent.input(input, { target: { value: '05' } });
    expect(screen.getByTestId('state').textContent).toBe('05');
  });
});
