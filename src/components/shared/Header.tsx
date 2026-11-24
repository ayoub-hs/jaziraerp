import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  Store,
  RefreshCw,
  DollarSign,
  Archive,
  Lock,
  Unlock,
  AlertCircle,
  X,
  MoreVertical,
  ArrowLeft,
  User,
  LogOut
} from 'lucide-react';
import type { RegisterSession, Cashier } from '../../types/index.js';
import { syncManager, type SyncState } from '../../services/syncManager.js';
import type { PendingSyncItem } from '../../db/clientDb.js';
import { AuthCredentialsModal } from './AuthCredentialsModal.js';
import { authService } from '../../services/authService.js';
import { isAdminAuthenticated } from '../../services/adminSession.js';
import { getShopInfo, subscribeShopInfo } from '../../services/shopInfo.js';
import { DEFAULT_SHOP_NAME, shopInitial } from '../../../shared/branding.js';

export type AppWorkspace = 'POS' | 'BACKOFFICE';

interface HeaderProps {
  workspace: AppWorkspace;
  onSelectWorkspace: (workspace: AppWorkspace) => void;
  activeSession: RegisterSession | null;
  currentCashier?: Cashier | null;
  onOpenCashierSwitch?: () => void;
  syncState: SyncState;
  pendingSyncCount: number;
  reviewSyncCount?: number;
  onManualSync: () => void;
  onOpenCashMovement: () => void;
  onOpenSessionModal: () => void;
  onCloseSessionModal: () => void;
  onLockSession: () => void;
  openSessions?: RegisterSession[];
  onSelectSession?: (session: RegisterSession) => void;
}

interface HeaderMenuProps {
  open: boolean;
  onClose: () => void;
  activeSession: RegisterSession | null;
  currentCashier?: Cashier | null;
  onOpenCashierSwitch?: () => void;
  onOpenCashMovement: () => void;
  onOpenSessionModal: () => void;
  onCloseSessionModal: () => void;
  onLockSession: () => void;
  onSelectWorkspace: (workspace: AppWorkspace) => void;
  workspace: AppWorkspace;
  showWorkspaceAction?: boolean;
  className?: string;
}

const HeaderMenu: React.FC<HeaderMenuProps> = ({
  open,
  onClose,
  activeSession,
  currentCashier,
  onOpenCashierSwitch,
  onOpenCashMovement,
  onOpenSessionModal,
  onCloseSessionModal,
  onLockSession,
  onSelectWorkspace,
  workspace,
  showWorkspaceAction = false,
  className = ''
}) => {
  if (!open) return null;

  const run = (action: () => void) => {
    onClose();
    action();
  };

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <div
        role="menu"
        className={`absolute top-full right-0 mt-1 z-50 w-64 bg-surface-container-high border border-surface-container-highest rounded-2xl shadow-2xl py-1.5 text-xs text-on-surface divide-y divide-surface-container-highest animate-in fade-in slide-in-from-top-2 duration-150 ${className}`}
      >
        <div className="p-1 space-y-0.5">
          {onOpenCashierSwitch && (
            <button
              type="button"
              role="menuitem"
              title="Changer de caissier"
              onClick={() => run(onOpenCashierSwitch)}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-left transition-colors"
            >
              <User className="w-4 h-4 text-primary shrink-0" />
              <span className="truncate">{currentCashier ? currentCashier.name : 'Choisir un caissier'}</span>
            </button>
          )}
          {activeSession?.status === 'OPEN' && (
            <button
              type="button"
              role="menuitem"
              onClick={() => run(onOpenCashMovement)}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-left transition-colors"
            >
              <DollarSign className="w-4 h-4 text-primary shrink-0" />
              <span>Mouvement de caisse</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => run(activeSession?.status === 'OPEN' ? onCloseSessionModal : onOpenSessionModal)}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-left transition-colors"
          >
            <Archive className="w-4 h-4 text-error shrink-0" />
            <span>{activeSession?.status === 'OPEN' ? 'Clôturer la caisse' : 'Ouvrir la caisse'}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => run(onLockSession)}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-left transition-colors"
          >
            <Lock className="w-4 h-4 text-tertiary shrink-0" />
            <span>Verrouiller</span>
          </button>
        </div>

        {showWorkspaceAction && (
          <div className="p-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => run(() => onSelectWorkspace('BACKOFFICE'))}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-surface-container font-semibold text-left transition-colors"
            >
              <LayoutDashboard className="w-4 h-4 text-on-surface-variant shrink-0" />
              <span>Back-office</span>
            </button>
          </div>
        )}
      </div>
    </>
  );
};

const WorkspaceButton: React.FC<{
  workspace: AppWorkspace;
  onSelectWorkspace: (workspace: AppWorkspace) => void;
}> = ({ workspace, onSelectWorkspace }) => (
  <button
    type="button"
    onClick={() => onSelectWorkspace(workspace === 'POS' ? 'BACKOFFICE' : 'POS')}
    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface border border-surface-container-high transition-colors text-xs font-semibold"
    title={workspace === 'POS' ? 'Ouvrir le back-office' : 'Retour à la caisse'}
  >
    {workspace === 'POS' ? <LayoutDashboard className="w-3.5 h-3.5 text-primary" /> : <ArrowLeft className="w-3.5 h-3.5 text-primary" />}
    <span>{workspace === 'POS' ? 'Back-office' : 'Caisse'}</span>
  </button>
);

export const Header: React.FC<HeaderProps> = ({
  workspace,
  onSelectWorkspace,
  activeSession,
  currentCashier,
  onOpenCashierSwitch,
  syncState,
  pendingSyncCount,
  reviewSyncCount = 0,
  onManualSync,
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
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAuthConfigured, setIsAuthConfigured] = useState<boolean>(authService.isConfigured());
  const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
  const [reviewItems, setReviewItems] = useState<PendingSyncItem[]>([]);
  const [isRetryingReview, setIsRetryingReview] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);

  useEffect(() => {
    authService.syncStatus().then(st => setIsAuthConfigured(st.configured));
  }, []);

  useEffect(() => {
    const onDenied = () => setStorageWarning(true);
    window.addEventListener('erp:storage-persist-denied', onDenied);
    return () => window.removeEventListener('erp:storage-persist-denied', onDenied);
  }, []);

  useEffect(() => {
    if (!isMenuOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMenuOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isMenuOpen]);

  const handleLock = () => {
    if (!isAuthConfigured) {
      setIsAuthModalOpen(true);
    } else {
      onLockSession();
    }
  };

  const sessionBadge = (compact: boolean) => {
    if (activeSession && activeSession.status === 'OPEN') {
      return (
        <div
          className="flex items-center gap-1.5 bg-surface-container border border-surface-container-high px-2.5 py-1 rounded-lg text-xs min-w-0"
          title={activeSession.session_number}
        >
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
          {openSessions.length > 1 && onSelectSession ? (
            <select
              value={activeSession.id}
              onChange={e => {
                const target = openSessions.find(session => session.id === e.target.value);
                if (target) onSelectSession(target);
              }}
              className="bg-transparent text-primary font-semibold text-xs max-w-[140px] outline-none cursor-pointer truncate"
            >
              {openSessions.map(session => (
                <option key={session.id} value={session.id} className="bg-surface-container text-on-surface">
                  {session.counter_name}
                </option>
              ))}
            </select>
          ) : (
            <span className="font-semibold text-on-surface truncate max-w-[150px]">
              Caisse {activeSession.session_number.slice(-3)}
            </span>
          )}
        </div>
      );
    }

    if (openSessions.length > 0 && onSelectSession) {
      return (
        <select
          defaultValue=""
          onChange={e => {
            const target = openSessions.find(session => session.id === e.target.value);
            if (target) onSelectSession(target);
          }}
          className="bg-surface-container border border-surface-container-high text-tertiary font-semibold text-xs rounded-lg px-2 py-1 max-w-[150px] outline-none cursor-pointer"
          title="Choisir une caisse ouverte"
        >
          <option value="" disabled className="bg-surface-container text-on-surface">Choisir une caisse…</option>
          {openSessions.map(session => (
            <option key={session.id} value={session.id} className="bg-surface-container text-on-surface">
              {session.counter_name}
            </option>
          ))}
        </select>
      );
    }

    return (
      <button
        type="button"
        onClick={onOpenSessionModal}
        className="flex items-center gap-1 bg-tertiary-container hover:bg-tertiary text-on-tertiary font-bold px-2.5 py-1 rounded-lg text-xs transition-colors shrink-0"
      >
        <Unlock className="w-3.5 h-3.5" />
        <span>{compact ? 'Ouvrir' : 'Ouvrir caisse'}</span>
      </button>
    );
  };

  const syncBadge = () => (
    <button
      type="button"
      onClick={onManualSync}
      title="Cliquez pour synchroniser manuellement"
      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
        syncState === 'ONLINE_SYNCED'
          ? 'bg-primary/10 border-primary/30 text-primary'
          : syncState === 'SYNCING'
          ? 'bg-secondary/10 border-secondary/30 text-secondary'
          : 'bg-tertiary/10 border-tertiary/30 text-tertiary'
      }`}
    >
      {syncState === 'ONLINE_SYNCED' ? (
        <>
          <span className="w-1.5 h-1.5 rounded-full bg-primary" />
          <span className="hidden md:inline">En ligne</span>
        </>
      ) : syncState === 'SYNCING' ? (
        <>
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          <span className="hidden md:inline">Sync…</span>
        </>
      ) : (
        <>
          <AlertCircle className="w-3.5 h-3.5" />
          <span>{pendingSyncCount}</span>
        </>
      )}
    </button>
  );

  return (
    <header className="bg-surface-container-low text-on-surface border-b border-surface-container-highest/60 shadow-sm select-none sticky top-0 z-30 shrink-0 pt-[var(--sat)]">
      {storageWarning && (
        <div role="status" className="bg-warning/15 border-b border-warning/30 text-warning text-pos-badge px-3 py-1 flex items-center justify-between gap-2">
          <span>Stockage persistant refusé : le navigateur peut effacer la file hors-ligne. Sauvegardez régulièrement.</span>
          <button type="button" onClick={() => setStorageWarning(false)} className="font-bold" aria-label="Fermer l’avertissement">✕</button>
        </div>
      )}
      {/* Phone header */}
      <div className="flex sm:hidden w-full px-3 h-14 items-center justify-between gap-2 relative">
        {workspace === 'BACKOFFICE' ? (
          <button
            type="button"
            onClick={() => onSelectWorkspace('POS')}
            className="flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl bg-primary-container text-on-primary-container text-sm font-bold shrink-0"
            aria-label="Retour à la caisse"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Caisse</span>
          </button>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center font-black font-headline text-sm shrink-0">
              {brandInitial}
            </div>
            <span className="text-sm font-bold font-headline tracking-tight truncate">
              {shopName}
            </span>
          </div>
        )}

        <div className="flex items-center gap-1.5 min-w-0">
          {activeSession && activeSession.status === 'OPEN' ? (
            <button
              type="button"
              onClick={() => setIsMenuOpen(true)}
              className="flex items-center gap-1.5 bg-surface-container border border-surface-container-high px-2.5 py-1.5 rounded-lg text-xs font-semibold text-on-surface min-w-0"
              title={`${activeSession.counter_name} · ${activeSession.session_number}`}
            >
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
              <span className="truncate">Caisse {activeSession.session_number.slice(-3)}</span>
            </button>
          ) : (
            sessionBadge(true)
          )}
          {workspace === 'POS' && (
            <button
              type="button"
              onClick={() => onSelectWorkspace('BACKOFFICE')}
              className="w-10 h-10 flex items-center justify-center rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors shrink-0"
              title="Ouvrir le back-office"
              aria-label="Back-office"
            >
              <Store className="w-4 h-4" />
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsMenuOpen(open => !open)}
              className="w-11 h-11 flex items-center justify-center rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors"
              title="Menu"
              aria-label="Menu"
            >
              <MoreVertical className="w-5 h-5" />
            </button>
            <HeaderMenu
              open={isMenuOpen}
              onClose={() => setIsMenuOpen(false)}
              activeSession={activeSession}
              currentCashier={currentCashier}
              onOpenCashierSwitch={onOpenCashierSwitch}
              onOpenCashMovement={onOpenCashMovement}
              onOpenSessionModal={onOpenSessionModal}
              onCloseSessionModal={onCloseSessionModal}
              onLockSession={handleLock}
              onSelectWorkspace={onSelectWorkspace}
              workspace={workspace}
              showWorkspaceAction={workspace === 'POS'}
              className="right-0"
            />
          </div>
        </div>
      </div>

      {/* Desktop / tablet header */}
      <div className="hidden sm:flex w-full px-4 py-2 items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-primary-container text-on-primary-container flex items-center justify-center font-black font-headline text-base shrink-0">
              {brandInitial}
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold font-headline tracking-tight text-on-surface leading-tight truncate">
                {shopName}
              </h1>
              <p className="text-pos-badge text-on-surface-variant font-semibold uppercase tracking-wider leading-none">
                {workspace === 'POS' ? 'Caisse' : 'Back-office'}
              </p>
            </div>
          </div>
          <WorkspaceButton workspace={workspace} onSelectWorkspace={onSelectWorkspace} />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {sessionBadge(false)}
          {syncBadge()}
          {reviewSyncCount > 0 && (
            <button
              type="button"
              onClick={async () => {
                const items = await syncManager.getReviewItems();
                setReviewItems(items);
                setIsReviewModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-error-container/30 text-error border border-error/40 hover:bg-error-container/50 transition-colors"
              title="Opérations nécessitant une vérification"
            >
              <AlertCircle className="w-3.5 h-3.5" />
              <span>{reviewSyncCount}</span>
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsMenuOpen(open => !open)}
              className="w-9 h-9 flex items-center justify-center rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors"
              title="Menu"
              aria-label="Menu"
            >
              <MoreVertical className="w-5 h-5" />
            </button>
            <HeaderMenu
              open={isMenuOpen}
              onClose={() => setIsMenuOpen(false)}
              activeSession={activeSession}
              currentCashier={currentCashier}
              onOpenCashierSwitch={onOpenCashierSwitch}
              onOpenCashMovement={onOpenCashMovement}
              onOpenSessionModal={onOpenSessionModal}
              onCloseSessionModal={onCloseSessionModal}
              onLockSession={handleLock}
              onSelectWorkspace={onSelectWorkspace}
              workspace={workspace}
            />
          </div>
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

      {isReviewModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-container border border-surface-container-highest text-on-surface rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-surface-container-highest pb-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-error" />
                <h3 className="font-bold text-sm">Opérations à vérifier ({reviewItems.length})</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsReviewModalOpen(false)}
                className="text-on-surface-variant hover:text-on-surface p-1 rounded-lg hover:bg-surface-container-high transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-60 overflow-y-auto space-y-2">
              {reviewItems.map(item => (
                <div key={item.temp_client_id} className="p-3 bg-surface-container-high/80 rounded-xl border border-surface-container-highest text-xs space-y-1">
                  <div className="flex justify-between font-mono font-bold text-on-surface">
                    <span>{item.action_type}</span>
                    <span className="text-pos-badge text-on-surface-variant">{item.temp_client_id}</span>
                  </div>
                  <div className="text-error font-semibold text-xs">
                    Erreur: {item.error || 'Vérification requise'}
                  </div>
                  {isAdminAuthenticated() && (
                    <button
                      type="button"
                      onClick={async () => {
                        const reason = window.prompt('Motif de l’annulation de cette opération :');
                        if (!reason || reason.trim().length < 3) return;
                        try {
                          await syncManager.voidReviewItem(item.temp_client_id, reason.trim());
                          setReviewItems(await syncManager.getReviewItems());
                        } catch (err: any) {
                          window.alert(err?.message || 'Échec de l’annulation.');
                        }
                      }}
                      className="mt-1 min-h-[32px] px-2 py-1 rounded-lg bg-error/10 border border-error/30 text-error font-bold text-pos-badge hover:bg-error/20"
                    >
                      Annuler l’opération (admin)
                    </button>
                  )}
                </div>
              ))}
              {reviewItems.length === 0 && (
                <div className="text-center py-6 text-on-surface-variant text-xs">
                  Aucune opération en attente de vérification.
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-2 border-t border-surface-container-highest">
              <button
                type="button"
                onClick={() => setIsReviewModalOpen(false)}
                className="flex-1 py-2 bg-surface-container-high hover:bg-surface-bright font-bold rounded-xl text-xs text-on-surface transition-colors"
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
