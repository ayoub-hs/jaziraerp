const COUNTER_KEY = 'jazira_pos_counter';

/**
 * The register counter this browser/device works on. A phone must not adopt
 * the desktop's open register session: each device keeps its own counter name
 * and asks the server only for that counter's session.
 */
export function readPosCounter(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const value = localStorage.getItem(COUNTER_KEY)?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

export function writePosCounter(name: string | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const value = String(name || '').trim();
    if (value) localStorage.setItem(COUNTER_KEY, value);
    else localStorage.removeItem(COUNTER_KEY);
  } catch {
    // A read-only storage must not block the register.
  }
}
