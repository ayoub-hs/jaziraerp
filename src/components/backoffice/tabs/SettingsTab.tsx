import React from 'react';
import { ShopSettingsPanel } from '../ShopSettingsPanel.js';
import { TaxSettingsPanel } from '../TaxSettingsPanel.js';
import { FiscalPeriodsPanel } from '../FiscalPeriodsPanel.js';
import { ModulesSettingsPanel } from './settings/ModulesSettingsPanel.js';
import { PaymentsSettingsPanel } from './settings/PaymentsSettingsPanel.js';
import { SecuritySettingsPanel } from './settings/SecuritySettingsPanel.js';
import { BackupSettingsPanel } from './settings/BackupSettingsPanel.js';

/** Settings is deliberately a composition of focused panels. */
export const SettingsTab: React.FC = () => (
  <div className="space-y-6">
    <ModulesSettingsPanel />
    <PaymentsSettingsPanel />
    <ShopSettingsPanel />
    <SecuritySettingsPanel />
    <BackupSettingsPanel />
    <TaxSettingsPanel />
    <FiscalPeriodsPanel />
  </div>
);
