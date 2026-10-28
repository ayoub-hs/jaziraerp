// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { DateInput } from './DateInput.js';

describe('DateInput Component', () => {
  it('renders initial value formatted as DD/MM/YYYY when given ISO format', () => {
    const onChange = vi.fn();
    render(<DateInput value="2026-10-27" onChange={onChange} valueFormat="ISO" />);
    
    const textInput = screen.getByPlaceholderText('JJ/MM/AAAA') as HTMLInputElement;
    expect(textInput.value).toBe('27/10/2026');
  });

  it('handles user typing a valid DD/MM/YYYY date and emits ISO string', () => {
    const onChange = vi.fn();
    render(<DateInput value="" onChange={onChange} valueFormat="ISO" />);
    
    const textInput = screen.getByPlaceholderText('JJ/MM/AAAA') as HTMLInputElement;
    fireEvent.change(textInput, { target: { value: '15/08/2026' } });
    
    expect(onChange).toHaveBeenCalledWith('2026-08-15');
  });

  it('handles user typing a valid DD/MM/YYYY date and emits DMY when configured', () => {
    const onChange = vi.fn();
    render(<DateInput value="" onChange={onChange} valueFormat="DMY" />);
    
    const textInput = screen.getByPlaceholderText('JJ/MM/AAAA') as HTMLInputElement;
    fireEvent.change(textInput, { target: { value: '15/08/2026' } });
    
    expect(onChange).toHaveBeenCalledWith('15/08/2026');
  });

  it('handles user clearing the input and emits empty string', () => {
    const onChange = vi.fn();
    render(<DateInput value="2026-10-27" onChange={onChange} valueFormat="ISO" />);
    
    const textInput = screen.getByPlaceholderText('JJ/MM/AAAA') as HTMLInputElement;
    fireEvent.change(textInput, { target: { value: '' } });
    
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('syncs from hidden native date picker change', () => {
    const onChange = vi.fn();
    const { container } = render(<DateInput value="" onChange={onChange} valueFormat="ISO" />);
    
    const hiddenInput = container.querySelector('input[type="date"]') as HTMLInputElement;
    expect(hiddenInput).not.toBeNull();
    
    fireEvent.change(hiddenInput, { target: { value: '2026-12-31' } });
    
    expect(onChange).toHaveBeenCalledWith('2026-12-31');
    const textInput = screen.getByPlaceholderText('JJ/MM/AAAA') as HTMLInputElement;
    expect(textInput.value).toBe('31/12/2026');
  });
});
