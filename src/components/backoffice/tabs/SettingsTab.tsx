import React, { useState } from 'react';
import { Settings } from 'lucide-react';
import { CompanySettingsPanel } from './settings/CompanySettingsPanel.js';
import { SalesDefaultsPanel } from './settings/SalesDefaultsPanel.js';
import { PromotionsPanel } from './settings/PromotionsPanel.js';
import { DocumentsSettingsPanel } from './settings/DocumentsSettingsPanel.js';
import { ModulesSettingsPanel } from './settings/ModulesSettingsPanel.js';
import { PaymentsSettingsPanel } from './settings/PaymentsSettingsPanel.js';
import { DeliverySettingsPanel } from './settings/DeliverySettingsPanel.js';
import { SecuritySettingsPanel } from './settings/SecuritySettingsPanel.js';
import { BackupSettingsPanel } from './settings/BackupSettingsPanel.js';
import { AppearanceSettingsPanel } from './settings/AppearanceSettingsPanel.js';
import { SettingsNav } from './settings/SettingsNav.js';
import {
  SETTINGS_SECTION_IDS,
  SETTINGS_SECTION_LABELS,
  type SettingsSection
} from './settings/settingsSections.js';
import { TaxSettingsPanel } from '../TaxSettingsPanel.js';
import { FiscalPeriodsPanel } from '../FiscalPeriodsPanel.js';

function readInitialSection(): SettingsSection {
  if (typeof window === 'undefined') return 'COMPANY';
  const raw = new URLSearchParams(window.location.search).get('section')?.toUpperCase();
  return raw && SETTINGS_SECTION_IDS.has(raw) ? (raw as SettingsSection) : 'COMPANY';
}

function replaceSectionInUrl(section: SettingsSection): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const url = new URL(window.location.href);
  url.searchParams.set('section', section.toLowerCase());
  window.history.replaceState(
    { view: 'BACKOFFICE', tab: 'SETTINGS', section },
    '',
    url
  );
}

export const SettingsTab: React.FC = () => {
  const [activeSection, setActiveSection] = useState<SettingsSection>(readInitialSection);
  const [dirty, setDirty] = useState(false);

  const selectSection = (next: SettingsSection) => {
    if (next === activeSection) return;
    if (dirty && !window.confirm('Des modifications ne sont pas enregistrées. Quitter cette section ?')) {
      return;
    }
    setDirty(false);
    setActiveSection(next);
    replaceSectionInUrl(next);
  };

  const renderSection = () => {
    switch (activeSection) {
      case 'COMPANY':
        return <CompanySettingsPanel onDirtyChange={setDirty} />;
      case 'SALES':
        return <SalesDefaultsPanel onDirtyChange={setDirty} />;
      case 'PROMOTIONS':
        return <PromotionsPanel />;
      case 'DOCUMENTS':
        return <DocumentsSettingsPanel onDirtyChange={setDirty} />;
      case 'MODULES':
        return <ModulesSettingsPanel />;
      case 'PAYMENTS':
        return <PaymentsSettingsPanel />;
      case 'DELIVERY':
        return <DeliverySettingsPanel onOpenModules={() => selectSection('MODULES')} />;
      case 'TAX':
        return <TaxSettingsPanel />;
      case 'FISCAL':
        return <FiscalPeriodsPanel />;
      case 'APPEARANCE':
        return <AppearanceSettingsPanel />;
      case 'BACKUP':
        return <BackupSettingsPanel />;
      case 'SECURITY':
        return <SecuritySettingsPanel />;
      default:
        return null;
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-surface-container p-5 rounded-2xl border border-surface-container-highest/60 shadow-sm flex items-center gap-3">
        <div className="w-11 h-11 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
          <Settings className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-black text-on-surface">Paramètres</h1>
          <p className="text-xs text-on-surface-variant font-medium mt-0.5">
            {SETTINGS_SECTION_LABELS[activeSection]} — configuration de l'entreprise, des capacités
            et de la conformité.
          </p>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row gap-6 items-start">
        <SettingsNav activeSection={activeSection} onSelect={selectSection} />
        <div className="flex-1 min-w-0 w-full">{renderSection()}</div>
      </div>
    </div>
  );
};
