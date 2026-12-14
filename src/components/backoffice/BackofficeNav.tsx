import React, { useState } from 'react';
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
  Menu,
  X,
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
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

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
  const [mobileOpen, setMobileOpen] = useState(false);
  const drawerRef = useDialogA11y<HTMLDivElement>(mobileOpen, () => setMobileOpen(false));

  const handleSelectTab = (tab: BackofficeTab) => {
    onSelectTab(tab);
    setMobileOpen(false);
  };
  const canAccess = (tab: BackofficeTab): boolean =>
    canAccessBackofficeTab(tab, {
      enabledModules,
      isAdmin,
      hasSession: canManageOrders,
      capabilities
    });

  const getNavTabClass = (tab: BackofficeTab) =>
    `flex items-center gap-2.5 px-3 py-2 min-h-[44px] rounded-xl transition-all whitespace-nowrap text-xs font-semibold ${
      activeTab === tab
        ? 'bg-primary-container text-on-primary-container shadow-[0_0_20px_0_rgba(16,185,129,0.25)] font-bold'
        : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface'
    }`;

  const groups = NAV_GROUPS
    .map(group => ({ ...group, items: group.items.filter(item => canAccess(item.tab)) }))
    .filter(group => group.items.length > 0);

  const accountButton = (
    <>
      {isAdmin && (
        <button
          type="button"
          onClick={() => { setMobileOpen(false); onOpenSupport(); }}
          className="flex w-full items-center gap-2.5 px-3 py-2 min-h-[44px] rounded-xl text-xs font-bold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
        >
          <Info className="w-4 h-4" />
          <span>À propos / Support</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setMobileOpen(false);
          if (isAdmin) {
            void onLogout();
          } else {
            onOpenAdminLogin();
          }
        }}
        className="flex w-full items-center gap-2.5 px-3 py-2 min-h-[44px] rounded-xl text-xs font-bold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high border border-surface-container-highest/60 transition-colors cursor-pointer"
      >
        <ShieldCheck className="w-4 h-4" />
        <span>
          {isAdmin
            ? `Admin · ${adminName || 'Connecté'}`
            : 'Connexion administrateur'}
        </span>
      </button>
    </>
  );

  return (
    <>
      {/* T19: phone top bar — the grouped navigation lives in a drawer below md. */}
      <div className="md:hidden flex items-center justify-between gap-2 px-3 py-2 bg-surface-container-low border-b border-surface-container-high/60 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-primary-container flex items-center justify-center text-on-primary-container font-black text-sm shrink-0">
            {brandInitial}
          </div>
          <span className="font-headline font-bold text-sm text-on-surface truncate">{shopName}</span>
        </div>
        <button
          type="button"
          aria-label="Ouvrir le menu"
          aria-haspopup="dialog"
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen(true)}
          className="min-h-[44px] min-w-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl bg-surface-container border border-surface-container-highest/60 text-on-surface text-xs font-bold shrink-0"
        >
          <Menu className="w-5 h-5" />
          Menu
        </button>
      </div>

      <aside className="hidden md:flex md:flex-col md:w-60 bg-surface-container-low text-on-surface shrink-0 md:overflow-y-auto border-r border-surface-container-high/80">
        <div className="p-3.5 border-b border-surface-container-high/60 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-primary-container flex items-center justify-center text-on-primary-container font-black text-sm shadow-[0_0_15px_rgba(16,185,129,0.3)]">
            {brandInitial}
          </div>
          <div className="flex flex-col">
            <span className="font-headline font-bold text-sm text-on-surface leading-tight">{shopName}</span>
            <span className="text-[10px] font-bold text-primary uppercase tracking-widest">Back-Office ERP</span>
          </div>
        </div>
        <nav className="flex-1 flex flex-col p-2 gap-1 text-xs font-semibold">
          {groups.map(group => (
            <div key={group.label}>
              <p className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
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
        </nav>
        <div className="p-2 mt-2 border-t border-surface-container-high/50 pt-2 space-y-1">
          {accountButton}
        </div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div aria-hidden="true" onClick={() => setMobileOpen(false)} className="absolute inset-0 bg-black/50" />
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Menu du back-office"
            data-dialog="backoffice-mobile-menu"
            className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-surface-container-low text-on-surface flex flex-col shadow-xl border-r border-surface-container-high/60"
          >
            <div className="p-3 border-b border-surface-container-high/60 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-primary-container flex items-center justify-center text-on-primary-container font-black text-sm shrink-0">
                  {brandInitial}
                </div>
                <span className="font-headline font-bold text-sm text-on-surface truncate">{shopName}</span>
              </div>
              <button
                type="button"
                aria-label="Fermer le menu"
                onClick={() => setMobileOpen(false)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-on-surface-variant hover:bg-surface-container-high shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-2 space-y-3 text-xs font-semibold" aria-label="Sections du back-office">
              {groups.map(group => (
                <div key={group.label}>
                  <p className="px-3 pt-1 pb-1 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                    {group.label}
                  </p>
                  {group.items.map(item => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.tab}
                        type="button"
                        onClick={() => handleSelectTab(item.tab)}
                        className={`w-full ${getNavTabClass(item.tab)}`}
                        aria-current={activeTab === item.tab ? 'page' : undefined}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="p-2 border-t border-surface-container-high/50 space-y-1">
              {accountButton}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
