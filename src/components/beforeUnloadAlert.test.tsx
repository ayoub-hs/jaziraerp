// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';

// Lightweight component matching App.tsx's beforeunload hook
function BeforeUnloadHookTester({
  activeSession,
  openSessions
}: {
  activeSession: { status: string } | null;
  openSessions: Array<{ status: string }>;
}) {
  React.useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasOpenSession =
        (activeSession && activeSession.status === 'OPEN') ||
        (Array.isArray(openSessions) && openSessions.some(s => s.status === 'OPEN'));
      if (hasOpenSession) {
        e.preventDefault();
        e.returnValue = 'Attention : Une session de caisse est toujours ouverte. Veuillez clôturer la caisse avant de quitter l\'application.';
        return e.returnValue;
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [activeSession, openSessions]);

  return <div>App Content</div>;
}

function createBeforeUnloadEvent() {
  const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
  let returnValue: any = '';
  Object.defineProperty(event, 'returnValue', {
    get: () => returnValue,
    set: (v) => {
      returnValue = v;
    },
    configurable: true,
  });
  return event;
}

describe('App beforeunload Cash Session Guard', () => {
  it('prevents unload and sets warning when activeSession is OPEN', () => {
    const { unmount } = render(
      <BeforeUnloadHookTester
        activeSession={{ status: 'OPEN' }}
        openSessions={[]}
      />
    );

    const event = createBeforeUnloadEvent();
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault');

    window.dispatchEvent(event);

    expect(preventDefaultSpy).toHaveBeenCalled();
    expect(event.returnValue).toContain('session de caisse est toujours ouverte');

    unmount();
  });

  it('prevents unload when any session in openSessions has OPEN status', () => {
    const { unmount } = render(
      <BeforeUnloadHookTester
        activeSession={null}
        openSessions={[{ status: 'OPEN' }]}
      />
    );

    const event = createBeforeUnloadEvent();
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault');

    window.dispatchEvent(event);

    expect(preventDefaultSpy).toHaveBeenCalled();
    expect(event.returnValue).toContain('session de caisse est toujours ouverte');

    unmount();
  });

  it('does NOT block unload when session is closed or null', () => {
    const { unmount } = render(
      <BeforeUnloadHookTester
        activeSession={{ status: 'CLOSED' }}
        openSessions={[]}
      />
    );

    const event = createBeforeUnloadEvent();
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault');

    window.dispatchEvent(event);

    expect(preventDefaultSpy).not.toHaveBeenCalled();
    expect(event.returnValue).toBe('');

    unmount();
  });
});
