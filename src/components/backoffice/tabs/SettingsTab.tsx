import React from 'react';
import { ShopSettingsPanel } from '../ShopSettingsPanel.js';
import { TaxSettingsPanel } from '../TaxSettingsPanel.js';
import { FiscalPeriodsPanel } from '../FiscalPeriodsPanel.js';

/** Settings is deliberately a composition of the three focused panels. */
export const SettingsTab: React.FC = () => (
  <div className="space-y-6">
    <ShopSettingsPanel />
    <TaxSettingsPanel />
    <FiscalPeriodsPanel />
  </div>
);
