import React, { useState, useEffect } from 'react';
import { 
  Monitor, 
  Smartphone, 
  Settings, 
  Wifi, 
  WifiOff, 
  RefreshCw, 
  DollarSign, 
  Archive, 
  Lock, 
  Unlock,
  Printer,
  Usb,
  Bluetooth,
  AlertCircle,
  X,
  MoreVertical,
  ArrowLeft,
  Check,
  User,
  Clock
} from 'lucide-react';
import type { RegisterSession, Cashier } from '../../types/index.js';
import { syncManager, type SyncState } from '../../services/syncManager.js';
import type { PendingSyncItem } from '../../db/clientDb.js';
import { formatMoney } from '../../utils/formatters.js';
import { webUsbPrinter, type UsbPrinterStatus } from '../../services/hardware/webusb.js';
import { webBluetoothPrinter, type BluetoothPrinterStatus } from '../../services/hardware/webbluetooth.js';
import { nativeSppPrinter, type SppPrinterStatus } from '../../services/hardware/nativeSpp.js';
import { AuthCredentialsModal } from './AuthCredentialsModal.js';
import { authService } from '../../services/authService.js';
import { getShopInfo, subscribeShopInfo } from '../../services/shopInfo.js';
import { DEFAULT_SHOP_NAME, shopInitial } from '../../../shared/branding.js';

interface HeaderProps {
  currentView: 'DESKTOP_POS' | 'MOBILE_REGISTER' | 'BACKOFFICE';
  onSelectView: (view: 'DESKTOP_POS' | 'MOBILE_REGISTER' | 'BACKOFFICE') => void;
  activeSession: RegisterSession | null;
  currentCashier?: Cashier | null;
  onOpenCashierSwitch?: () => void;
  syncState: SyncState;
  pendingSyncCount: number;
  reviewSyncCount?: number;
  onManualSync: () => void;
  onPopDrawer: () => void;
  onOpenCashMovement: () => void;
  onOpenSessionModal: () => void;
  onCloseSessionModal: () => void;
  onLockSession: () => void;
  openSessions?: RegisterSession[];
  onSelectSession?: (session: RegisterSession) => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentView,
  onSelectView,
  activeSession,
  currentCashier,
  onOpenCashierSwitch,
  syncState,
  pendingSyncCount,
  reviewSyncCount = 0,
  onManualSync,
  onPopDrawer,
  onOpenCashMovement,
  onOpenSessionModal,
  onCloseSessionModal,
  onLockSession,
  openSessions = [],
  onSelectSession
}) => {
  const [shopName, setShopName] = useState(() => getShopInfo().shop_name || DEFAULT_SHOP_NAME);
  useEffect(() => subscribeShopInfo(info => {
    setShopName(info.shop_name || DEFAULT_SHOP_NAME);
  }), []);
  const brandInitial = shopInitial(shopName);
  const [usbStatus, setUsbStatus] = useState<UsbPrinterStatus>(webUsbPrinter.getStatus());
  const [btStatus, setBtStatus] = useState<BluetoothPrinterStatus>(webBluetoothPrinter.getStatus());
  const [sppStatus, setSppStatus] = useState<SppPrinterStatus>(nativeSppPrinter.getStatus());
  const [serialPortInfo, setSerialPortInfo] = useState<string | null>(null);
  const [printerHardwareInfo, setPrinterHardwareInfo] = useState<{ connected: boolean; device_name?: string; driver_type?: string } | null>(null);
  const [drawerKicking, setDrawerKicking] = useState(false);
  const [drawerCooldown, setDrawerCooldown] = useState(false);
  const [printCooldown, setPrintCooldown] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAuthConfigured, setIsAuthConfigured] = useState<boolean>(authService.isConfigured());
  const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
  const [reviewItems, setReviewItems] = useState<PendingSyncItem[]>([]);
  const [isRetryingReview, setIsRetryingReview] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [currentTime, setCurrentTime] = useState(() => new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    authService.syncStatus().then(st => setIsAuthConfigured(st.configured));
  }, []);

  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMobileMenuOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isMobileMenuOpen]);

  useEffect(() => {
    const unsubUsb = webUsbPrinter.subscribeStatus(setUsbStatus);
    const unsubBt = webBluetoothPrinter.subscribeStatus(setBtStatus);
    const unsubSpp = nativeSppPrinter.subscribeStatus(setSppStatus);

    // Check for connected USB Serial Cash Drawer on /dev/ttyUSB*
    fetch('/api/hardware/drawer/status')
      .then(res => res.json())
      .then(data => {
        if (data.detected && data.port) {
          setSerialPortInfo(data.port);
        }
      })
      .catch(() => {});

    // Check for connected USB POS Thermal Printer (matches Kotlin DesktopReceiptPrinter)
    fetch('/api/hardware/printer/status')
      .then(res => res.json())
      .then(data => {
        setPrinterHardwareInfo(data);
      })
      .catch(() => setPrinterHardwareInfo({ connected: false }));

    return () => {
      unsubUsb();
      unsubBt();
      unsubSpp();
    };
  }, []);

  const handleDrawerClick = async () => {
    if (drawerCooldown) return;
    setDrawerCooldown(true);
    setDrawerKicking(true);
    try {
      await onPopDrawer();
    } finally {
      setTimeout(() => {
        setDrawerKicking(false);
        setDrawerCooldown(false);
      }, 1000);
    }
  };

  const handlePrintClick = async () => {
    if (printCooldown) return;
    setPrintCooldown(true);
    setTimeout(() => setPrintCooldown(false), 1000);

    if (printerHardwareInfo?.connected) {
      // Printer is already connected via direct libusb driver! Print a quick test slip
      try {
        const res = await fetch('/api/hardware/printer/print', { method: 'POST' });
        if (res.ok) {
          alert('Ticket de test envoyé à l\'imprimante H313 POS !');
        } else {
          const data = await res.json();
          alert(data.error || 'Erreur impression');
        }
      } catch (e: any) {
        alert(e.message || 'Erreur de communication imprimante');
      }
      return;
    }
    if (usbStatus.isSupported && !usbStatus.isConnected) {
      try {
        await webUsbPrinter.requestAndConnect();
      } catch (err: any) {
        if (err?.name !== 'NotFoundError' && !err?.message?.includes('No device selected')) {
          alert(err.message || "Échec de connexion à l'imprimante USB");
        }
      }
    }
  };
  return (
    <header className="bg-surface-container-low text-on-surface border-b border-surface-container-highest/60 shadow-lg select-none sticky top-0 z-30 shrink-0 pt-[var(--sat)] backdrop-blur-xl">
      {/* Compact Mobile Header (<640px only) */}
      <div className="flex sm:hidden w-full px-3 h-14 max-h-[56px] items-center justify-between gap-2 relative">
        {/* [back to register when in Backoffice | logo/short company name] */}
        {currentView === 'BACKOFFICE' && (
          <button
            onClick={() => onSelectView('MOBILE_REGISTER')}
            className="flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl bg-primary-container text-on-primary-container text-sm font-bold shrink-0 shadow-md"
            aria-label="Retour à la caisse"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Caisse</span>
          </button>
        )}
        <div className={`${currentView === 'BACKOFFICE' ? 'hidden' : 'flex'} items-center gap-2 min-w-0 shrink`}>
          <div className="w-7 h-7 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center font-black font-headline text-sm shadow-[0_0_10px_rgba(16,185,129,0.3)] shrink-0">
            {brandInitial}
          </div>
          <span className="text-sm font-bold font-headline tracking-tight text-on-surface truncate whitespace-nowrap">
            {shopName}
          </span>
        </div>

        {/* [session name, truncate] */}
        <div className="min-w-0 flex-1 flex justify-center px-1">
          {activeSession && activeSession.status === 'OPEN' ? (
            <div
              className="flex items-center gap-1.5 bg-surface-container border border-surface-container-high px-2.5 py-1 rounded-lg text-xs max-w-full"
              title={activeSession.session_number}
            >
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-primary animate-pulse shrink-0"></span>
              <span className="font-semibold text-primary truncate whitespace-nowrap">
                {activeSession.counter_name}
              </span>
            </div>
          ) : openSessions && openSessions.length > 0 ? (
            <div
              className="flex items-center gap-1 bg-tertiary-container/20 border border-tertiary-container/40 px-2 py-1 rounded-lg text-xs max-w-full"
              title={openSessions[0].session_number}
            >
              <span className="text-tertiary font-medium truncate whitespace-nowrap">
                {openSessions[0].counter_name}
              </span>
            </div>
          ) : (
            <button
              onClick={onOpenSessionModal}
              className="bg-tertiary-container hover:bg-tertiary text-on-tertiary font-bold px-2.5 py-1 rounded-lg text-xs truncate whitespace-nowrap shadow-sm"
            >
              Ouvrir
            </button>
          )}
        </div>

        {/* [⋮ menu] (44px target) */}
        <button
          onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          className="w-11 h-11 flex items-center justify-center rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors shrink-0"
          title="Menu des options"
          aria-label="Menu"
        >
          <MoreVertical className="w-5 h-5" />
        </button>

        {/* ⋮ Menu dropdown */}
        {isMobileMenuOpen && (
          <>
            <div
              className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs"
              onClick={() => setIsMobileMenuOpen(false)}
            />
            <div className="absolute top-full right-2 mt-1 z-50 w-64 bg-surface-container-high border border-surface-container-highest rounded-2xl shadow-2xl py-1.5 text-xs text-on-surface divide-y divide-surface-container-highest animate-in fade-in slide-in-from-top-2 duration-150">
              <div className="p-1 space-y-0.5">
                <p className="px-3 pt-1 pb-0.5 text-pos-badge font-bold uppercase tracking-wide text-on-surface-variant">Aller à</p>
                {([
                  ['MOBILE_REGISTER', 'Caisse'],
                  ['DESKTOP_POS', 'Comptoir'],
                  ['BACKOFFICE', 'Backoffice']
                ] as const).map(([view, label]) => (
                  <button
                    key={view}
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      onSelectView(view);
                    }}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 min-h-[44px] rounded-xl hover:bg-surface-container font-semibold text-left transition-colors ${
                      currentView === view ? 'text-primary bg-surface-container' : 'text-on-surface'
                    }`}
                  >
                    <span>{label}</span>
                    {currentView === view && <Check className="w-4 h-4 shrink-0 text-primary" />}
                  </button>
                ))}
              </div>
              <div className="p-1 space-y-0.5">
                {onOpenCashierSwitch && (
                  <button
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      onOpenCashierSwitch();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-on-surface transition-colors text-left"
                  >
                    <User className="w-4 h-4 text-primary shrink-0" />
                    <span>Caissier : {currentCashier ? currentCashier.name : 'Sélectionner...'}</span>
                  </button>
                )}

                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onOpenCashMovement();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-on-surface transition-colors text-left"
                >
                  <DollarSign className="w-4 h-4 text-primary shrink-0" />
                  <span>Mouvement de caisse</span>
                </button>

                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    if (activeSession?.status === 'OPEN') {
                      onCloseSessionModal();
                    } else {
                      onOpenSessionModal();
                    }
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-on-surface transition-colors text-left"
                >
                  <Archive className="w-4 h-4 text-error shrink-0" />
                  <span>{activeSession?.status === 'OPEN' ? 'Clôturer la caisse' : 'Ouvrir la caisse'}</span>
                </button>

                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    handleDrawerClick();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-on-surface transition-colors text-left"
                >
                  <Archive className="w-4 h-4 text-tertiary shrink-0" />
                  <span>Ouvrir le tiroir</span>
                </button>

                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    handlePrintClick();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-on-surface transition-colors text-left"
                >
                  <Printer className="w-4 h-4 text-secondary shrink-0" />
                  <span>Imprimante</span>
                </button>

                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    if (!isAuthConfigured) {
                      setIsAuthModalOpen(true);
                    } else {
                      onLockSession();
                    }
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-on-surface transition-colors text-left"
                >
                  <Lock className="w-4 h-4 text-tertiary shrink-0" />
                  <span>Verrouiller</span>
                </button>

                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onSelectView('BACKOFFICE');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-on-surface transition-colors text-left"
                >
                  <Settings className="w-4 h-4 text-on-surface-variant shrink-0" />
                  <span>Paramètres</span>
                </button>
              </div>

              <div className="p-2.5 flex items-center justify-between text-pos-badge text-on-surface-variant">
                <span>Statut Sync:</span>
                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    onManualSync();
                  }}
                  className="flex items-center gap-1 font-bold text-on-surface hover:text-primary transition-colors"
                >
                  {syncState === 'ONLINE_SYNCED' ? (
                    <span className="text-primary">En ligne</span>
                  ) : syncState === 'SYNCING' ? (
                    <span className="text-secondary">Sync...</span>
                  ) : (
                    <span className="text-tertiary">Hors ligne ({pendingSyncCount})</span>
                  )}
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Desktop / Tablet Header (>=640px) */}
      <div className="hidden sm:flex w-full px-4 py-2.5 items-center justify-between gap-3 overflow-x-auto">
        {/* Brand & View Switcher */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary-container text-on-primary-container flex items-center justify-center font-black font-headline text-base shadow-[0_0_16px_rgba(16,185,129,0.3)] ring-1 ring-primary/30">
              {brandInitial}
            </div>
            <div>
              <h1 className="text-base font-bold font-headline tracking-tight text-on-surface leading-tight">
                {shopName}
              </h1>
              <p className="text-[10px] text-primary uppercase font-bold tracking-widest leading-none">
                POS Suite
              </p>
            </div>
          </div>

          {/* Nav Tabs */}
          <nav className="flex items-center bg-surface-container p-1 rounded-xl text-xs font-semibold ml-2 border border-surface-container-high shadow-inner">
            <button
              onClick={() => onSelectView('DESKTOP_POS')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all btn-tactile ${
                currentView === 'DESKTOP_POS'
                  ? 'bg-primary-container text-on-primary-container shadow-[0_0_20px_0_rgba(16,185,129,0.25)] font-bold'
                  : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Comptoir de Vente</span>
            </button>
            <button
              onClick={() => onSelectView('MOBILE_REGISTER')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all btn-tactile ${
                currentView === 'MOBILE_REGISTER'
                  ? 'bg-primary-container text-on-primary-container shadow-[0_0_20px_0_rgba(16,185,129,0.25)] font-bold'
                  : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Caisse Mobile</span>
            </button>
            <button
              onClick={() => onSelectView('BACKOFFICE')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all btn-tactile ${
                currentView === 'BACKOFFICE'
                  ? 'bg-primary-container text-on-primary-container shadow-[0_0_20px_0_rgba(16,185,129,0.25)] font-bold'
                  : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Back-Office & Stocks</span>
            </button>
          </nav>
        </div>

        {/* Center/Right: Session Status, Clock, Cashier, Sync Badge, Hardware Actions */}
        <div className="flex items-center gap-2 sm:gap-2.5 flex-nowrap shrink-0">
          {/* Real-time Clock */}
          <div className="hidden lg:flex items-center gap-1.5 text-on-surface-variant text-xs font-mono font-medium px-2.5 py-1 rounded-lg bg-surface-container border border-surface-container-high">
            <Clock className="w-3.5 h-3.5 text-primary" />
            <span>{currentTime}</span>
          </div>

          {/* Active Session Badge & Switcher */}
          {activeSession && activeSession.status === 'OPEN' ? (
            <div className="flex items-center gap-2 bg-surface-container border border-surface-container-high px-2.5 py-1 rounded-lg text-xs" title={activeSession.session_number}>
              <span className="inline-block w-2 h-2 rounded-full bg-primary-container animate-pulse ring-2 ring-primary/20"></span>
              {openSessions && openSessions.length > 1 ? (
                <select
                  value={activeSession.id}
                  onChange={(e) => {
                    const target = openSessions.find(s => s.id === e.target.value);
                    if (target && onSelectSession) onSelectSession(target);
                  }}
                  className="bg-surface-container-lowest text-primary font-semibold text-xs border border-surface-container-highest rounded px-1.5 py-0.5 outline-none cursor-pointer"
                  title={activeSession.session_number}
                >
                  {openSessions.map(s => (
                    <option key={s.id} value={s.id} title={s.session_number} className="bg-surface-container text-on-surface">
                      {s.counter_name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="font-semibold text-on-surface" title={activeSession.session_number}>
                  {activeSession.counter_name}
                </span>
              )}
            </div>
          ) : openSessions && openSessions.length > 0 ? (
            <div className="flex items-center gap-1.5 bg-tertiary-container/20 border border-tertiary-container/40 px-2 py-1 rounded-lg text-xs">
              <span className="text-tertiary font-medium hidden sm:inline">Caisse dispo:</span>
              <select
                defaultValue=""
                onChange={(e) => {
                  const target = openSessions.find(s => s.id === e.target.value);
                  if (target && onSelectSession) onSelectSession(target);
                }}
                className="bg-surface-container-lowest text-tertiary font-semibold text-xs border border-tertiary-container/50 rounded px-1.5 py-0.5 outline-none cursor-pointer"
              >
                <option value="" disabled className="bg-surface-container text-on-surface">Sélectionner caisse...</option>
                {openSessions.map(s => (
                  <option key={s.id} value={s.id} title={s.session_number} className="bg-surface-container text-on-surface">
                    {s.counter_name}
                  </option>
                ))}
              </select>
              <button
                onClick={onOpenSessionModal}
                className="bg-tertiary-container hover:bg-tertiary text-on-tertiary font-bold px-2 py-0.5 rounded text-xs ml-1 shadow-sm"
                title="Ouvrir une nouvelle session"
              >
                +
              </button>
            </div>
          ) : (
            <button
              onClick={onOpenSessionModal}
              className="flex items-center gap-1.5 bg-tertiary-container hover:bg-tertiary text-on-tertiary font-bold px-3 py-1 rounded-lg text-xs shadow-[0_0_12px_rgba(245,158,11,0.25)] transition-all"
            >
              <Unlock className="w-3.5 h-3.5" />
              Ouvrir Caisse
            </button>
          )}

          {/* Active Cashier Badge & Quick Switcher */}
          {onOpenCashierSwitch && (
            <button
              type="button"
              onClick={onOpenCashierSwitch}
              className="flex items-center gap-2 bg-surface-container hover:bg-surface-container-high border border-surface-container-high px-2.5 py-1 rounded-lg text-xs transition-colors shrink-0"
              title="Changer de caissier (Code PIN)"
            >
              <div className="w-6 h-6 rounded-full bg-secondary-container text-secondary flex items-center justify-center font-bold text-[10px] ring-1 ring-secondary/40">
                {currentCashier ? currentCashier.name.slice(0, 2).toUpperCase() : 'OP'}
              </div>
              <div className="flex flex-col text-left hidden md:flex">
                <span className="font-semibold text-on-surface leading-tight text-xs truncate max-w-[100px]">
                  {currentCashier ? currentCashier.name : 'Caissier'}
                </span>
                <span className="text-[10px] text-on-surface-variant leading-none">Opérateur</span>
              </div>
            </button>
          )}

          {/* Sync Status Badge */}
          <div
            onClick={onManualSync}
            title="Cliquez pour synchroniser manuellement"
            className="cursor-pointer flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition-all"
            style={{
              backgroundColor:
                syncState === 'ONLINE_SYNCED'
                  ? 'rgba(16, 185, 129, 0.15)'
                  : syncState === 'SYNCING'
                  ? 'rgba(99, 102, 241, 0.15)'
                  : 'rgba(245, 158, 11, 0.15)',
              borderColor:
                syncState === 'ONLINE_SYNCED'
                  ? 'rgba(16, 185, 129, 0.4)'
                  : syncState === 'SYNCING'
                  ? 'rgba(99, 102, 241, 0.4)'
                  : 'rgba(245, 158, 11, 0.4)',
              color:
                syncState === 'ONLINE_SYNCED'
                  ? '#4edea3'
                  : syncState === 'SYNCING'
                  ? '#c0c1ff'
                  : '#ffb95f'
            }}
          >
            {syncState === 'ONLINE_SYNCED' ? (
              <>
                <span className="w-2 h-2 rounded-full bg-primary ring-2 ring-primary/30 animate-pulse"></span>
                <span className="font-medium">En ligne</span>
              </>
            ) : syncState === 'SYNCING' ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 text-secondary animate-spin" />
                <span className="font-medium">Sync...</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-tertiary" />
                <span className="font-medium">Hors ligne ({pendingSyncCount})</span>
              </>
            )}
          </div>

          {/* Review items badge */}
          {reviewSyncCount > 0 && (
            <button
              type="button"
              onClick={async (e) => {
                e.stopPropagation();
                const items = await syncManager.getReviewItems();
                setReviewItems(items);
                setIsReviewModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-error-container/30 text-error border border-error/40 hover:bg-error-container/50 transition-colors shrink-0"
              title="Cliquer pour afficher les opérations nécessitant une vérification"
            >
              <AlertCircle className="w-3.5 h-3.5 text-error" />
              <span>{reviewSyncCount} à vérifier</span>
            </button>
          )}

          {/* USB Printer (Desktop) */}
          <button
            disabled={printCooldown}
            onClick={handlePrintClick}
            title={
              printerHardwareInfo?.connected
                ? `H313 POS Imprimante Connectée (${printerHardwareInfo.driver_type}) — Cliquez pour tester`
                : usbStatus.isConnected
                ? `Connecté: ${usbStatus.deviceName}`
                : 'Connecter l\'imprimante thermique USB 58mm (H313 POS)'
            }
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
              printCooldown ? 'opacity-50 cursor-not-allowed ' : ''
            }${
              printerHardwareInfo?.connected || usbStatus.isConnected
                ? 'bg-primary/10 border-primary/40 text-primary shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                : 'bg-surface-container border-surface-container-high text-on-surface-variant hover:text-on-surface'
            }`}
          >
            {(printerHardwareInfo?.connected || usbStatus.isConnected) ? (
              <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
            ) : (
              <Usb className="w-3.5 h-3.5 text-secondary" />
            )}
            <span className="hidden xl:inline">
              {printerHardwareInfo?.connected ? 'Imprimante Prête' : usbStatus.isConnected ? 'USB Prêt' : 'Imprimante Non Branchée'}
            </span>
          </button>

          {/* Bluetooth Printer (Mobile) */}
          {(btStatus.isSupported || sppStatus.isSupported) && (
            <button
              onClick={async () => {
                const anyConnected = btStatus.isConnected || sppStatus.isConnected;
                if (!anyConnected) {
                  try {
                    if (sppStatus.isSupported) {
                      try {
                        await nativeSppPrinter.autoConnect();
                        return;
                      } catch (sppErr: any) {
                        if (sppErr?.code === 'NO_BONDED' || sppErr?.code === 'NOT_NATIVE') {
                          console.warn('[Header] No SPP candidate, trying BLE:', sppErr);
                        } else {
                          alert(sppErr.message || "Échec de connexion à l'imprimante Bluetooth");
                          return;
                        }
                      }
                    }
                    await webBluetoothPrinter.requestAndConnect();
                  } catch (err: any) {
                    alert(err.message || "Échec de connexion à l'imprimante Bluetooth");
                  }
                }
              }}
              title={
                sppStatus.isConnected
                  ? `Connecté (SPP): ${sppStatus.deviceName}`
                  : btStatus.isConnected
                  ? `Connecté: ${btStatus.deviceName}`
                  : "Associer l'imprimante de reçus Bluetooth 58mm"
              }
              className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                btStatus.isConnected || sppStatus.isConnected
                  ? 'bg-primary/10 border-primary/40 text-primary'
                  : 'bg-surface-container border-surface-container-high text-on-surface-variant hover:text-on-surface'
              }`}
            >
              <Bluetooth className="w-3.5 h-3.5 text-secondary" />
              <span className="hidden xl:inline">{btStatus.isConnected || sppStatus.isConnected ? 'BT Prêt' : 'Associer BT'}</span>
            </button>
          )}

          {/* Quick Drawer Action */}
          <button
            disabled={drawerCooldown || drawerKicking}
            onClick={handleDrawerClick}
            title={
              drawerKicking
                ? 'Impulsion tiroir envoyée !'
                : serialPortInfo
                ? `Ouvrir le tiroir-caisse (USB Série: ${serialPortInfo})`
                : 'Ouvrir le tiroir-caisse'
            }
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all ${
              drawerCooldown ? 'opacity-50 cursor-not-allowed ' : ''
            }${
              drawerKicking
                ? 'bg-tertiary text-on-tertiary border-tertiary-container font-bold scale-95 shadow-md'
                : serialPortInfo
                ? 'bg-surface-container hover:bg-surface-container-high text-tertiary border-tertiary-container/40 hover:text-on-surface'
                : 'bg-surface-container hover:bg-surface-container-high text-on-surface border-surface-container-high'
            }`}
          >
            <Archive className={`w-3.5 h-3.5 text-tertiary ${drawerKicking ? 'animate-bounce' : ''}`} />
            <span className="hidden md:inline">{drawerKicking ? 'Ouvert !' : 'Tiroir'}</span>
            {serialPortInfo && !drawerKicking && (
              <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" title={`Connected on ${serialPortInfo}`} />
            )}
          </button>

          {activeSession?.status === 'OPEN' && (
            <>
              <button
                onClick={onOpenCashMovement}
                title="Mouvement de caisse (Entrée / Sortie)"
                className="flex items-center gap-1 bg-surface-container hover:bg-surface-container-high text-on-surface px-2.5 py-1 rounded-lg text-xs font-semibold border border-surface-container-high transition-colors"
              >
                <DollarSign className="w-3.5 h-3.5 text-primary" />
                <span className="hidden md:inline">Mouvement</span>
              </button>

              <button
                onClick={onCloseSessionModal}
                title="Clôturer la session de caisse et auditer les espèces"
                className="flex items-center gap-1 bg-error-container/20 hover:bg-error-container/40 text-error px-2.5 py-1 rounded-lg text-xs font-semibold border border-error/40 transition-colors"
              >
                <Archive className="w-3.5 h-3.5" />
                <span className="inline">Clôturer</span>
              </button>
            </>
          )}

          {/* Lock Counter Screen Button */}
          <button
            onClick={() => {
              if (!isAuthConfigured) {
                setIsAuthModalOpen(true);
              } else {
                onLockSession();
              }
            }}
            title={isAuthConfigured ? "Verrouiller Caisse (Code PIN requis)" : "Configurer le code PIN pour verrouiller"}
            className="flex items-center gap-1 bg-surface-container hover:bg-surface-container-high text-tertiary hover:text-on-surface px-2.5 py-1 rounded-lg text-xs font-semibold border border-surface-container-high transition-colors"
          >
            <Lock className="w-3.5 h-3.5 text-tertiary" />
            <span className="hidden md:inline">Verrouiller</span>
          </button>
        </div>
      </div>

      <AuthCredentialsModal
        isOpen={isAuthModalOpen}
        mode={isAuthConfigured ? 'CHANGE' : 'SETUP'}
        onClose={() => setIsAuthModalOpen(false)}
        onSuccess={() => {
          setIsAuthConfigured(true);
          setIsAuthModalOpen(false);
        }}
      />

      {/* Sync Review Items Modal */}
      {isReviewModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 text-slate-100 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-rose-400" />
                <h3 className="font-bold text-sm">Opérations à vérifier ({reviewItems.length})</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsReviewModalOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-60 overflow-y-auto space-y-2">
              {reviewItems.map(item => (
                <div key={item.temp_client_id} className="p-3 bg-slate-800/80 rounded-xl border border-slate-700 text-xs space-y-1">
                  <div className="flex justify-between font-mono font-bold text-slate-300">
                    <span>{item.action_type}</span>
                    <span className="text-pos-badge text-slate-400">{item.temp_client_id}</span>
                  </div>
                  <div className="text-rose-400 font-semibold text-xs">
                    Erreur: {item.error || 'Vérification requise'}
                  </div>
                </div>
              ))}
              {reviewItems.length === 0 && (
                <div className="text-center py-6 text-slate-400 text-xs">
                  Aucune opération en attente de vérification.
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setIsReviewModalOpen(false)}
                className="flex-1 py-2 bg-slate-800 hover:bg-slate-700 font-bold rounded-xl text-xs text-slate-300 transition-colors"
              >
                Fermer
              </button>
              <button
                type="button"
                disabled={isRetryingReview || reviewItems.length === 0}
                onClick={async () => {
                  setIsRetryingReview(true);
                  try {
                    await syncManager.retryReviewItems();
                    setIsReviewModalOpen(false);
                  } finally {
                    setIsRetryingReview(false);
                  }
                }}
                className="flex-1 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 font-bold rounded-xl text-xs text-white transition-colors flex items-center justify-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRetryingReview ? 'animate-spin' : ''}`} />
                <span>{isRetryingReview ? 'Nouvel essai...' : 'Réessayer'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
