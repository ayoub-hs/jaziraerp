import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AppErrorBoundary } from './components/shared/AppErrorBoundary.js';
import './index.css';
import { initPwa } from './pwa';
import { installApiUrlPatch, isNativeApp } from './services/serverUrl.js';
import { installAdminAuthFetch } from './services/adminSession.js';
import { BluetoothLowEnergy } from '@capgo/capacitor-bluetooth-low-energy';
import { Capacitor, SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core';
import { initBackButton } from './utils/backButton.js';
import { installNumberInputGuards } from './utils/numberInputGuard.js';

// Strip stuck leading zeros and select-on-focus for every number input
installNumberInputGuards();

// Mark document root for native-only touch and layout rules
if (Capacitor.isNativePlatform()) {
  document.documentElement.classList.add('native-app');
  document.documentElement.style.backgroundColor = '#0f172a';
  SystemBars.setStyle({ style: SystemBarsStyle.Dark, bar: SystemBarType.StatusBar }).catch(() => {});
}

// Attach native Android hardware back button handler
initBackButton();

// Best-effort request for persistent storage quota (never claimed as a durability guarantee)
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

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

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
);
