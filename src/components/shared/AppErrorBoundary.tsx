import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw, ShieldAlert } from 'lucide-react';
import { CLIENT_BUILD_ID } from '../../version.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { DEFAULT_SHOP_NAME, shopInitial } from '../../../shared/branding.js';

type BoundaryVariant = 'app' | 'view' | 'modal';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  variant?: BoundaryVariant;
  /** Change this value to let the boundary retry after navigation/modal changes. */
  resetKey?: string | number;
  onReload?: () => void;
}

interface AppErrorBoundaryState {
  error: Error | null;
  occurredAt: string | null;
}

const LAST_ERROR_KEY = 'aljazira_last_ui_error';

function reloadApplication(): void {
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

/**
 * Keeps a render exception local to a view or modal instead of unmounting the
 * whole POS. The fallback never clears IndexedDB, the offline queue or held
 * carts; reloading is the only destructive-ish action and is user initiated.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null, occurredAt: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error, occurredAt: new Date().toISOString() };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const detail = {
      message: error?.message || String(error),
      stack: error?.stack,
      componentStack: info.componentStack,
      buildId: CLIENT_BUILD_ID,
      occurredAt: this.state.occurredAt
    };
    console.error('[UI] Render error caught by boundary:', detail);
    try {
      localStorage.setItem(LAST_ERROR_KEY, JSON.stringify(detail));
    } catch {
      // Storage may be unavailable; the console trace is still useful.
    }
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null, occurredAt: null });
    }
  }

  private handleReload = (): void => {
    if (this.props.onReload) this.props.onReload();
    else reloadApplication();
  };

  private handleRetry = (): void => {
    this.setState({ error: null, occurredAt: null });
  };

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children;

    const shopName = getShopInfo().shop_name || DEFAULT_SHOP_NAME;
    const variant = this.props.variant || 'app';
    const isModal = variant === 'modal';
    const isView = variant === 'view';

    return (
      <div
        role="alert"
        aria-live="assertive"
        className={
          isModal
            ? 'fixed inset-0 z-[300] flex items-center justify-center bg-surface-container-lowest/80 p-4 backdrop-blur-sm print:hidden'
            : isView
            ? 'flex-1 min-h-0 flex items-center justify-center bg-surface p-4 overflow-y-auto print:hidden'
            : 'h-dvh flex items-center justify-center bg-surface p-4 overflow-y-auto text-on-surface print:hidden'
        }
      >
        <section
          className={
            isView
              ? 'w-full max-w-lg rounded-2xl border border-error/30 bg-surface-container p-5 shadow-2xl'
              : 'w-full max-w-xl rounded-2xl border border-error/30 bg-surface-container p-6 shadow-2xl'
          }
        >
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 shrink-0 rounded-xl bg-error-container/30 border border-error/40 text-error flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-black text-on-surface">
                {isView ? 'Cet écran a rencontré une erreur' : 'L’application a rencontré une erreur'}
              </h1>
              <p className="mt-1 text-xs text-on-surface-variant leading-relaxed">
                Vos données locales, les paniers en attente et la file de synchronisation sont conservés.
                Rechargez pour reprendre le travail ; si le problème revient, transmettez le diagnostic au support.
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-surface-container-highest/60 bg-surface-container-low p-3 text-[11px] text-on-surface-variant space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-on-surface inline-flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-tertiary" />
                {shopName} · {shopInitial(shopName)}
              </span>
              <span className="font-mono">{CLIENT_BUILD_ID}</span>
            </div>
            <p className="font-mono break-words text-error">{this.state.error.message || 'Erreur inconnue'}</p>
            {this.state.occurredAt && <p className="font-mono">{this.state.occurredAt}</p>}
          </div>

          <div className="mt-4 flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-primary hover:bg-primary-hover text-on-primary font-bold text-xs px-4 shadow-sm"
            >
              <RefreshCw className="w-4 h-4" />
              Recharger l’application
            </button>
            <button
              type="button"
              onClick={this.handleRetry}
              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest/60 text-on-surface font-bold text-xs px-4"
            >
              <RotateCcw className="w-4 h-4" />
              Réessayer
            </button>
          </div>
        </section>
      </div>
    );
  }
}
