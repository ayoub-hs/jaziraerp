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

  return (
      <aside className="w-full md:w-60 bg-surface-container-low text-on-surface flex md:flex-col shrink-0 overflow-x-auto border-r border-surface-container-high/80">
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
          {canAccess('DASHBOARD') && (
            <button
              onClick={() => onSelectTab('DASHBOARD')}
              className={getNavTabClass('DASHBOARD')}
            >
              <TrendingUp className="w-4 h-4" />
              <span>Tableau de bord</span>
            </button>
          )}
          <button
            onClick={() => onSelectTab('SALES')}
            className={getNavTabClass('SALES')}
          >
            <Receipt className="w-4 h-4" />
            <span>Ventes</span>
          </button>
          {canAccess('ORDERS') && (
            <button
              onClick={() => onSelectTab('ORDERS')}
              className={getNavTabClass('ORDERS')}
            >
              <ShoppingBag className="w-4 h-4" />
              <span>Commandes</span>
            </button>
          )}
          <button
            onClick={() => onSelectTab('CATALOG')}
            className={getNavTabClass('CATALOG')}
          >
            <Package className="w-4 h-4" />
            <span>Catalogue & Articles</span>
          </button>
          {canAccess('MATERIALS') && (
            <>
              <button
                onClick={() => onSelectTab('MATERIALS')}
                className={getNavTabClass('MATERIALS')}
              >
                <FlaskConical className="w-4 h-4" />
                <span>Matières Premières</span>
              </button>
              <button
                onClick={() => onSelectTab('PRODUCTION')}
                className={getNavTabClass('PRODUCTION')}
              >
                <Layers className="w-4 h-4" />
                <span>Production</span>
              </button>
            </>
          )}
          <button
            onClick={() => onSelectTab('CUSTOMERS')}
            className={getNavTabClass('CUSTOMERS')}
          >
            <Users className="w-4 h-4" />
            <span>Clients & Créances</span>
          </button>
          {canAccess('SUPPLIERS') && (
            <button
              onClick={() => onSelectTab('SUPPLIERS')}
              className={getNavTabClass('SUPPLIERS')}
            >
              <Truck className="w-4 h-4" />
              <span>Fournisseurs & Achats</span>
            </button>
          )}
          {canAccess('CONTAINERS') && (
            <button
              onClick={() => onSelectTab('CONTAINERS')}
              className={getNavTabClass('CONTAINERS')}
            >
              <Box className="w-4 h-4" />
              <span>Consignes</span>
            </button>
          )}
          {canAccess('COMMERCIAL_PAPER') && (
            <button
              onClick={() => onSelectTab('COMMERCIAL_PAPER')}
              className={getNavTabClass('COMMERCIAL_PAPER')}
            >
              <Landmark className="w-4 h-4" />
              <span>Effets (Chèques/Traites)</span>
            </button>
          )}
          {canAccess('WITHHOLDING') && (
            <button
              onClick={() => onSelectTab('WITHHOLDING')}
              className={getNavTabClass('WITHHOLDING')}
            >
              <Receipt className="w-4 h-4" />
              <span>TEJ & Retenues</span>
            </button>
          )}
          {canAccess('CASHIERS') && (
            <button
              onClick={() => onSelectTab('CASHIERS')}
              className={getNavTabClass('CASHIERS')}
            >
              <UserCheck className="w-4 h-4" />
              <span>Caissiers</span>
            </button>
          )}
          {canAccess('SESSIONS') && (
            <button
              onClick={() => onSelectTab('SESSIONS')}
              className={getNavTabClass('SESSIONS')}
            >
              <History className="w-4 h-4" />
              <span>Clôtures de Caisse</span>
            </button>
          )}
          {canAccess('SECURITY') && (
            <button
              onClick={() => onSelectTab('SECURITY')}
              className={getNavTabClass('SECURITY')}
            >
              <ShieldAlert className="w-4 h-4" />
              <span>Sécurité & journal</span>
            </button>
          )}
          {canAccess('ACCOUNTING') && (
            <button
              onClick={() => onSelectTab('ACCOUNTING')}
              className={getNavTabClass('ACCOUNTING')}
            >
              <TrendingUp className="w-4 h-4" />
              <span>Grand Livre</span>
            </button>
          )}
          {canAccess('ARCHIVES') && (
            <button
              onClick={() => onSelectTab('ARCHIVES')}
              className={getNavTabClass('ARCHIVES')}
            >
              <Archive className="w-4 h-4" />
              <span>Archives Modules</span>
            </button>
          )}
          {canAccess('REPORTS') && (
            <button
              onClick={() => onSelectTab('REPORTS')}
              className={getNavTabClass('REPORTS')}
            >
              <BarChart3 className="w-4 h-4" />
              <span>Rapports</span>
            </button>
          )}
          {canAccess('BACKUPS') && (
            <button
              onClick={() => onSelectTab('BACKUPS')}
              className={getNavTabClass('BACKUPS')}
            >
              <Database className="w-4 h-4" />
              <span>Sauvegardes</span>
            </button>
          )}
          {canAccess('SETTINGS') && (
            <button
              onClick={() => onSelectTab('SETTINGS')}
              className={getNavTabClass('SETTINGS')}
            >
              <Settings className="w-4 h-4" />
              <span>Paramètres</span>
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenSupport}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-bold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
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
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high border border-surface-container-highest/60 transition-colors cursor-pointer mt-2"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>
              {isAdmin
                ? `Admin · ${adminName || 'Connecté'}`
                : 'Connexion administrateur'}
            </span>
          </button>
        </nav>
      </aside>
  );
};
