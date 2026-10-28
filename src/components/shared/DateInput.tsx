import React, { useState, useEffect, useRef } from 'react';
import { Calendar } from 'lucide-react';
import { formatDate, parseDateToISO, formatToDMY } from '../../utils/formatters.js';

export interface DateInputProps {
  id?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  valueFormat?: 'ISO' | 'DMY';
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  min?: string;
  max?: string;
  'aria-label'?: string;
  title?: string;
}

/**
 * Standardized French Date Input (JJ/MM/AAAA) with integrated calendar picker.
 * Supports typing DD/MM/YYYY directly and native date picker synchronization.
 */
export const DateInput: React.FC<DateInputProps> = ({
  id,
  name,
  value,
  onChange,
  valueFormat = 'ISO',
  placeholder = 'JJ/MM/AAAA',
  required = false,
  disabled = false,
  className = '',
  min,
  max,
  'aria-label': ariaLabel,
  title,
}) => {
  // Compute initial display value (always in DD/MM/YYYY format)
  const computeDisplay = (val: string): string => {
    if (!val) return '';
    if (val.includes('/')) return val;
    return formatDate(val) || val;
  };

  const [displayText, setDisplayText] = useState<string>(() => computeDisplay(value));
  const hiddenDateRef = useRef<HTMLInputElement>(null);

  // Sync internal display when external value prop changes
  useEffect(() => {
    const expected = computeDisplay(value);
    setDisplayText(expected);
  }, [value]);

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    // Allow digits and slashes/dashes
    const sanitized = raw.replace(/[^\d\/\-]/g, '').slice(0, 10);
    setDisplayText(sanitized);

    if (!sanitized) {
      onChange('');
      return;
    }

    const iso = parseDateToISO(sanitized);
    if (iso) {
      if (valueFormat === 'ISO') {
        onChange(iso);
      } else {
        onChange(formatDate(iso));
      }
    }
  };

  const handlePickerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const isoVal = e.target.value;
    if (!isoVal) {
      setDisplayText('');
      onChange('');
      return;
    }
    const dmy = formatDate(isoVal);
    setDisplayText(dmy);
    if (valueFormat === 'ISO') {
      onChange(isoVal);
    } else {
      onChange(dmy);
    }
  };

  // Convert current value or displayText to ISO for the hidden input
  const pickerValue = parseDateToISO(displayText) || (valueFormat === 'ISO' ? value : parseDateToISO(value)) || '';

  const openPicker = () => {
    if (disabled) return;
    if (hiddenDateRef.current) {
      if ('showPicker' in hiddenDateRef.current && typeof (hiddenDateRef.current as any).showPicker === 'function') {
        try {
          (hiddenDateRef.current as any).showPicker();
          return;
        } catch {
          // fallback to focus/click
        }
      }
      hiddenDateRef.current.focus();
      hiddenDateRef.current.click();
    }
  };

  return (
    <div className={`relative flex items-center ${className}`}>
      <input
        id={id}
        name={name}
        type="text"
        placeholder={placeholder}
        value={displayText}
        onChange={handleTextChange}
        required={required}
        disabled={disabled}
        maxLength={10}
        aria-label={ariaLabel || title || placeholder}
        title={title || `Date (${placeholder})`}
        className="w-full h-full px-3 py-2 pr-9 bg-surface-container-high border border-surface-container-highest/60 text-on-surface rounded-xl font-mono text-xs focus:ring-1 focus:ring-primary focus:outline-none transition-all"
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={openPicker}
        disabled={disabled}
        aria-label="Ouvrir le calendrier"
        title="Choisir sur le calendrier"
        className="absolute right-2.5 text-on-surface-variant hover:text-primary transition-colors flex items-center justify-center p-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <Calendar className="w-4 h-4" />
      </button>
      <input
        ref={hiddenDateRef}
        type="date"
        aria-hidden="true"
        tabIndex={-1}
        value={pickerValue}
        min={min}
        max={max}
        onChange={handlePickerChange}
        disabled={disabled}
        className="sr-only pointer-events-none"
      />
    </div>
  );
};
