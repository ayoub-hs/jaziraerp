import React from 'react';
import ReactDOM from 'react-dom/client';
const isBackofficeRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/backoffice');
const posChunkPromise = !isBackofficeRoute
  ? (() => {
      if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
        performance.mark('pos-pos-chunk-start');
      }
      return import('./components/pos-v2/PosV2.js').then(module => {
        if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
          performance.mark('pos-pos-chunk-loaded');
        }
        return module;
      });
    })()
  : null;
const BackofficeApp = React.lazy(() => import('./components/backoffice/BackofficeApp.js').then(module => ({ default: module.BackofficeApp })));
const PosV2 = React.lazy(() => (posChunkPromise ?? import('./components/pos-v2/PosV2.js')).then(module => ({ default: module.PosV2 })));
import { AppErrorBoundary } from './components/shared/AppErrorBoundary.js';
import { SecuritySetupGate } from './components/shared/SecuritySetupGate.js';
import { BackofficeAuthGate } from './components/backoffice/BackofficeAuthGate.js';
import './index.css';
import { initPwa } from './pwa';
import { installApiUrlPatch, isNativeApp } from './services/serverUrl.js';
import { installAdminAuthFetch } from './services/adminSession.js';
import { BluetoothLowEnergy } from '@capgo/capacitor-bluetooth-low-energy';
import { Capacitor, SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core';
import { initBackButton } from './utils/backButton.js';
import { installNumberInputGuards } from './utils/numberInputGuard.js';
import { getThemeSnapshot, initTheme, subscribeTheme, THEME_COLORS } from './services/theme.js';

// Strip stuck leading zeros and select-on-focus for every number input
installNumberInputGuards();

// Apply the saved light/dark/system preference before the first render.
initTheme();

// Mark document root for native-only touch and layout rules.
if (Capacitor.isNativePlatform()) {
  document.documentElement.classList.add('native-app');
  const syncNativeTheme = () => {
    const resolved = getThemeSnapshot().resolved;
    document.documentElement.style.backgroundColor = THEME_COLORS[resolved].surface;
    SystemBars.setStyle({
      style: resolved === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
      bar: SystemBarType.StatusBar
    }).catch(() => {});
  };
  syncNativeTheme();
  subscribeTheme(syncNativeTheme);
}

// Attach native Android hardware back button handler
initBackButton();

// Best-effort request for persistent storage quota (never claimed as a durability guarantee)
if (navigator.storage?.persist) {
  navigator.storage.persist()
    .then(async (granted) => {
      const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : granted;
      if (!granted && !persisted) {
        console.warn('[storage] Persistent storage was denied; the browser may evict the offline queue.');
        window.dispatchEvent(new CustomEvent('erp:storage-persist-denied'));
      }
    })
    .catch(() => {});
}

// Capacitor native: bundled UI talks to the shop server via stored absolute
// URL, and Web Bluetooth calls route to the native BLE stack via the shim.
installApiUrlPatch();
installAdminAuthFetch();

if (isNativeApp()) {
  try {
    BluetoothLowEnergy.shimWebBluetooth();
  } catch (err) {
    console.warn('[ble] WebBluetooth shim install failed:', err);
  }
} else {
  initPwa(reload => {
    window.dispatchEvent(new CustomEvent('pwa-update-available', { detail: { reload } }));
  });
}

if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
  performance.mark('pos-react-boot');
}
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <SecuritySetupGate>
        {window.location.pathname.startsWith('/backoffice') ? (
          <React.Suspense fallback={<div className="p-8 text-sm text-on-surface-variant">Chargement du back-office…</div>}>
            <BackofficeAuthGate>
              <BackofficeApp />
            </BackofficeAuthGate>
          </React.Suspense>
        ) : (
          <React.Suspense fallback={<div className="p-8 text-sm text-on-surface-variant">Chargement de la caisse v2…</div>}>
            <PosV2 />
          </React.Suspense>
        )}
      </SecuritySetupGate>
    </AppErrorBoundary>
  </React.StrictMode>,
);
