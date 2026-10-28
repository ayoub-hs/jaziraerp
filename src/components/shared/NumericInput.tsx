import React, { useEffect, useState } from 'react';
import { sanitizeNumericInput } from '../../utils/formatters.js';

type NativeInputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type' | 'min'
>;

export interface NumericInputProps extends NativeInputProps {
  value: number;
  onValueChange: (value: number) => void;
  /** Lower bound applied to the emitted value (not to the text being typed). */
  min?: number;
  /** Value emitted while the field is empty or not a number (default 0). */
  emptyValue?: number;
  /** Render an empty field instead of "0" so the cashier never has to erase it. */
  hideZero?: boolean;
}

/**
 * Number field that keeps its own text so the cashier can clear it, retype it
 * and never ends up with a stuck leading zero ("05"), while the parent still
 * receives a clean number on every keystroke.
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  onValueChange,
  min,
  emptyValue = 0,
  hideZero = false,
  onFocus,
  onBlur,
  ...rest
}) => {
  const toText = (n: number): string => (hideZero && n === 0 ? '' : String(n));
  const clamp = (n: number): number => (min !== undefined && n < min ? min : n);
  const parse = (text: string): number => {
    const n = parseFloat(text);
    return Number.isFinite(n) ? clamp(n) : clamp(emptyValue);
  };

  const [text, setText] = useState<string>(toText(value));

  useEffect(() => {
    setText(current => (parse(current) === value ? current : toText(value)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <input
      {...rest}
      type="number"
      min={min}
      value={text}
      onFocus={e => {
        e.target.select();
        onFocus?.(e);
      }}
      onChange={e => {
        const sanitized = sanitizeNumericInput(e.target.value);
        setText(sanitized);
        onValueChange(parse(sanitized));
      }}
      onBlur={e => {
        setText(toText(parse(text)));
        onBlur?.(e);
      }}
    />
  );
};
