import React from 'react';
import {
  Archive,
  BarChart3,
  Box,
  Database,
  FlaskConical,
  History,
  Info,
  Landmark,
  Layers,
  Package,
  Receipt,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
  Truck,
  UserCheck,
  Users
} from 'lucide-react';
import { canAccessBackofficeTab } from '../../../shared/backofficeTabs.js';
import { useEnabledModules } from '../../hooks/useEnabledModules.js';
import type { Capabilities } from '../../services/capabilities.js';
import type { BackofficeTab } from '../../utils/backofficeRoute.js';

interface BackofficeNavProps {
  shopName: string;
  brandInitial: string;
  activeTab: BackofficeTab;
  onSelectTab: (tab: BackofficeTab) => void;
  isAdmin: boolean;
  capabilities: Capabilities;
  canManageOrders: boolean;
  adminName?: string;
  onLogout: () => void | Promise<void>;
  onOpenAdminLogin: () => void;
  onOpenSupport: () => void;
}

interface NavItem {
  tab: BackofficeTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavGroup {
  label: string;
  items: readonly NavItem[];
}

/**
 * Navigation is grouped by the employee's job, not by backend module. The tab
 * registry still decides whether a tab is available/read-only; this array only
 * decides where it appears and what it is called.
 */
const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: 'Pilotage',
    items: [
      { tab: 'DASHBOARD', label: 'Tableau de bord', icon: TrendingUp }
    ]
  },
  {
    label: 'Caisse',
    items: [
      { tab: 'SALES', label: 'Ventes', icon: Receipt },
      { tab: 'ORDERS', label: 'Commandes', icon: ShoppingBag },
      { tab: 'SESSIONS', label: 'Clôtures de caisse', icon: History }
    ]
  },
  {
    label: 'Catalogue & stock',
    items: [
      { tab: 'CATALOG', label: 'Catalogue & articles', icon: Package },
      { tab: 'MATERIALS', label: 'Matières premières', icon: FlaskConical },
      { tab: 'PRODUCTION', label: 'Production', icon: Layers },
      { tab: 'CONTAINERS', label: 'Consignes', icon: Box }
    ]
  },
  {
    label: 'Partenaires',
    items: [
      { tab: 'CUSTOMERS', label: 'Clients & créances', icon: Users },
      { tab: 'SUPPLIERS', label: 'Fournisseurs & achats', icon: Truck }
    ]
  },
  {
    label: 'Finance',
    items: [
      { tab: 'COMMERCIAL_PAPER', label: 'Chèques & traites', icon: Landmark },
      { tab: 'ACCOUNTING', label: 'Comptabilité', icon: TrendingUp },
      { tab: 'REPORTS', label: 'Rapports', icon: BarChart3 }
    ]
  },
  {
    label: 'Conformité',
    items: [
      { tab: 'WITHHOLDING', label: 'Retenues & TEJ', icon: Receipt }
    ]
  },
  {
    label: 'Administration',
    items: [
      { tab: 'CASHIERS', label: 'Caissiers', icon: UserCheck },
      { tab: 'SECURITY', label: 'Sécurité & journal', icon: ShieldAlert },
      { tab: 'EXCEPTIONS', label: 'Journal des exceptions', icon: ShieldAlert },
      { tab: 'BACKUPS', label: 'Sauvegardes', icon: Database },
      { tab: 'SETTINGS', label: 'Paramètres', icon: Settings },
      { tab: 'ARCHIVES', label: 'Historique', icon: Archive }
    ]
  }
];

export const BackofficeNav: React.FC<BackofficeNavProps> = ({
  shopName,
  brandInitial,
  activeTab,
  onSelectTab,
  isAdmin,
  capabilities,
  canManageOrders,
  adminName,
  onLogout,
  onOpenAdminLogin,
  onOpenSupport
}) => {
  const [enabledModules] = useEnabledModules();
  const canAccess = (tab: BackofficeTab): boolean =>
    canAccessBackofficeTab(tab, {
      enabledModules,
      isAdmin,
      hasSession: canManageOrders,
      capabilities
    });

  const getNavTabClass = (tab: BackofficeTab) =>
    `flex items-center gap-2.5 px-3 py-2 rounded-xl transition-all whitespace-nowrap text-xs font-semibold ${
      activeTab === tab
        ? 'bg-primary-container text-on-primary-container shadow-[0_0_20px_0_rgba(16,185,129,0.25)] font-bold'
        : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface'
    }`;

  const groups = NAV_GROUPS
    .map(group => ({ ...group, items: group.items.filter(item => canAccess(item.tab)) }))
    .filter(group => group.items.length > 0);

  return (
    <aside className="w-full md:w-60 bg-surface-container-low text-on-surface flex md:flex-col shrink-0 overflow-x-auto md:overflow-y-auto border-r border-surface-container-high/80">
      <div className="p-3.5 border-b border-surface-container-high/60 hidden md:flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-primary-container flex items-center justify-center text-on-primary-container font-black text-sm shadow-[0_0_15px_rgba(16,185,129,0.3)]">
          {brandInitial}
        </div>
        <div className="flex flex-col">
          <span className="font-headline font-bold text-sm text-on-surface leading-tight">{shopName}</span>
          <span className="text-[10px] font-bold text-primary uppercase tracking-widest">Back-Office ERP</span>
        </div>
      </div>
      <nav className="flex md:flex-col p-2 gap-1 text-xs font-semibold">
        {groups.map(group => (
          <div key={group.label} className="flex md:block gap-1">
            <p className="hidden md:block px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
              {group.label}
            </p>
            {group.items.map(item => {
              const Icon = item.icon;
              return (
                <button
                  key={item.tab}
                  type="button"
                  onClick={() => onSelectTab(item.tab)}
                  className={getNavTabClass(item.tab)}
                  aria-current={activeTab === item.tab ? 'page' : undefined}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
        <div className="flex md:block gap-1 mt-0 md:mt-2 border-t border-surface-container-high/50 pt-1 md:pt-2">
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenSupport}
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-bold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
            >
              <Info className="w-4 h-4" />
              <span>À propos / Support</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (isAdmin) {
                void onLogout();
              } else {
                onOpenAdminLogin();
              }
            }}
            className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high border border-surface-container-highest/60 transition-colors cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>
              {isAdmin
                ? `Admin · ${adminName || 'Connecté'}`
                : 'Connexion administrateur'}
            </span>
          </button>
        </div>
      </nav>
    </aside>
  );
};
