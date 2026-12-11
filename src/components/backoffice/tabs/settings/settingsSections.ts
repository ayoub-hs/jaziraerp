import type { ComponentType } from 'react';
import {
  Store,
  Calculator,
  FileText,
  Layers,
  CreditCard,
  Truck,
  Landmark,
  Calendar,
  HardDrive,
  ShieldCheck,
  Palette,
  BadgePercent
} from 'lucide-react';

export type SettingsSection =
  | 'COMPANY'
  | 'SALES'
  | 'PROMOTIONS'
  | 'DOCUMENTS'
  | 'MODULES'
  | 'PAYMENTS'
  | 'DELIVERY'
  | 'TAX'
  | 'FISCAL'
  | 'APPEARANCE'
  | 'BACKUP'
  | 'SECURITY';

export interface SettingsSectionDefinition {
  id: SettingsSection;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

export const SETTINGS_GROUPS: ReadonlyArray<{
  label: string;
  items: readonly SettingsSectionDefinition[];
}> = [
  {
    label: 'Configuration',
    items: [
      { id: 'COMPANY', label: 'Entreprise', icon: Store },
      { id: 'SALES', label: 'Ventes & tarifs', icon: Calculator },
      { id: 'PROMOTIONS', label: 'Promotions', icon: BadgePercent },
      { id: 'DOCUMENTS', label: 'Documents & mentions', icon: FileText }
    ]
  },
  {
    label: 'Capacités',
    items: [
      { id: 'MODULES', label: 'Modules & métier', icon: Layers },
      { id: 'PAYMENTS', label: 'Paiements', icon: CreditCard },
      { id: 'DELIVERY', label: 'Livraison', icon: Truck }
    ]
  },
  {
    label: 'Conformité',
    items: [
      { id: 'TAX', label: 'Fiscalité', icon: Landmark },
      { id: 'FISCAL', label: 'Périodes fiscales', icon: Calendar }
    ]
  },
  {
    label: 'Système',
    items: [
      { id: 'APPEARANCE', label: 'Apparence', icon: Palette },
      { id: 'BACKUP', label: 'Sauvegardes', icon: HardDrive },
      { id: 'SECURITY', label: 'Sécurité', icon: ShieldCheck }
    ]
  }
];

export const SETTINGS_SECTION_IDS = new Set<string>(
  SETTINGS_GROUPS.flatMap(group => group.items.map(item => item.id))
);

export const SETTINGS_SECTION_LABELS: Record<SettingsSection, string> = Object.fromEntries(
  SETTINGS_GROUPS.flatMap(group => group.items.map(item => [item.id, item.label]))
) as Record<SettingsSection, string>;
