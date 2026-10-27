// @vitest-environment jsdom
import React, { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { NumericInput } from './NumericInput';

const Harness: React.FC<{
  initial: number;
  min?: number;
  emptyValue?: number;
  hideZero?: boolean;
}> = ({ initial, min, emptyValue, hideZero }) => {
  const [v, setV] = useState(initial);
  return (
    <>
      <NumericInput
        aria-label="champ"
        value={v}
        onValueChange={setV}
        min={min}
        emptyValue={emptyValue}
        hideZero={hideZero}
      />
      <span data-testid="out">{v}</span>
    </>
  );
};

const field = () => screen.getByLabelText('champ') as HTMLInputElement;
const out = () => screen.getByTestId('out').textContent;

describe('NumericInput', () => {
  it('lets the cashier erase a 0 and type a new number without a leading zero', () => {
    render(<Harness initial={0} />);
    expect(field().value).toBe('0');
    fireEvent.change(field(), { target: { value: '' } });
    expect(field().value).toBe('');
    expect(out()).toBe('0');
    fireEvent.change(field(), { target: { value: '5' } });
    expect(field().value).toBe('5');
    expect(out()).toBe('5');
  });

  it('strips a leading zero typed in front of a digit', () => {
    render(<Harness initial={0} />);
    fireEvent.change(field(), { target: { value: '05' } });
    expect(field().value).toBe('5');
    expect(out()).toBe('5');
  });

  it('keeps decimals and trailing zeros as typed (0.5, 0.50, 12.500)', () => {
    render(<Harness initial={0} />);
    fireEvent.change(field(), { target: { value: '0.5' } });
    expect(field().value).toBe('0.5');
    expect(out()).toBe('0.5');
    fireEvent.change(field(), { target: { value: '0.50' } });
    expect(field().value).toBe('0.50');
    expect(out()).toBe('0.5');
    fireEvent.change(field(), { target: { value: '012.500' } });
    expect(field().value).toBe('12.500');
    expect(out()).toBe('12.5');
  });

  it('shows an empty field for zero when hideZero is set', () => {
    render(<Harness initial={0} hideZero />);
    expect(field().value).toBe('');
    fireEvent.change(field(), { target: { value: '2.5' } });
    expect(out()).toBe('2.5');
    fireEvent.change(field(), { target: { value: '' } });
    expect(field().value).toBe('');
    expect(out()).toBe('0');
  });

  it('emits emptyValue and clamps to min while empty, restoring the field on blur', () => {
    render(<Harness initial={3} min={1} emptyValue={1} />);
    fireEvent.change(field(), { target: { value: '' } });
    expect(field().value).toBe('');
    expect(out()).toBe('1');
    fireEvent.blur(field());
    expect(field().value).toBe('1');
  });

  it('follows external value changes', () => {
    const { rerender } = render(
      <NumericInput aria-label="champ" value={4} onValueChange={() => {}} />,
    );
    expect(field().value).toBe('4');
    rerender(<NumericInput aria-label="champ" value={9} onValueChange={() => {}} />);
    expect(field().value).toBe('9');
  });
});
