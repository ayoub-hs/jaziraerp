import { sanitizeNumericInput } from './formatters.js';

const nativeValueSetter = (): ((this: HTMLInputElement, v: string) => void) | undefined =>
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

/**
 * App-wide guard for <input type="number">: selects the content on focus (typing
 * replaces a pre-filled 0) and strips a stuck leading zero ("05" -> "5") before
 * React reads the value. The value is written through the prototype setter so
 * React's value tracker still sees a change and fires onChange.
 * Returns an uninstall function.
 */
export function installNumberInputGuards(doc: Document = document): () => void {
  const isNumberInput = (t: EventTarget | null): t is HTMLInputElement =>
    t instanceof HTMLInputElement && t.type === 'number';

  const onFocusIn = (e: Event): void => {
    if (isNumberInput(e.target)) e.target.select();
  };

  const onInput = (e: Event): void => {
    const el = e.target;
    if (!isNumberInput(el)) return;
    const fixed = sanitizeNumericInput(el.value);
    if (fixed !== el.value) nativeValueSetter()?.call(el, fixed);
  };

  doc.addEventListener('focusin', onFocusIn, true);
  doc.addEventListener('input', onInput, true);
  return () => {
    doc.removeEventListener('focusin', onFocusIn, true);
    doc.removeEventListener('input', onInput, true);
  };
}
