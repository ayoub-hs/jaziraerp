import React, { useCallback, useEffect, useState } from 'react';
import type { ContainerType, Customer, RegisterSession } from '../../types/index.js';
import { setCachedShopInfo } from '../../services/shopInfo.js';
import { fetchCapabilities, type Capabilities } from '../../services/capabilities.js';
import { ServerOff } from 'lucide-react';
import { ReceiptPrintModal } from '../shared/ReceiptPrintModal.js';
import { InvoicePrintModal } from '../shared/InvoicePrintModal.js';
import { DeliveryNotePrintModal } from '../shared/DeliveryNotePrintModal.js';

const Backoffice = React.lazy(() =>
  import('./Backoffice.js').then(module => ({ default: module.Backoffice }))
);

export const BackofficeApp: React.FC = () => {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [containerTypes, setContainerTypes] = useState<ContainerType[]>([]);
  const [activeSession, setActiveSession] = useState<RegisterSession | null>(null);
  const [printReceiptSaleId, setPrintReceiptSaleId] = useState<string | null>(null);
  const [printInvoiceSaleId, setPrintInvoiceSaleId] = useState<string | null>(null);
  const [printDeliveryNoteSaleId, setPrintDeliveryNoteSaleId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchCapabilities().then(next => {
      if (alive && next) setCapabilities(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  const loadAllData = useCallback(async () => {
    setLoadError(null);
    try {
      const [customersRes, containersRes, sessionRes, shopRes] = await Promise.all([
        fetch('/api/customers'),
        fetch('/api/containers'),
        fetch('/api/register/active'),
        fetch('/api/settings/shop')
      ]);
      if (customersRes.ok) setCustomers(await customersRes.json());
      if (containersRes.ok) setContainerTypes(await containersRes.json());
      if (sessionRes.ok) {
        const data = await sessionRes.json().catch(() => ({}));
        setActiveSession(data?.active_session || null);
      }
      if (shopRes.ok) setCachedShopInfo(await shopRes.json());
    } catch (err: any) {
      setLoadError(err?.message || 'Impossible de charger le back-office.');
    }
  }, []);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  // T21: the back-office is server-only. When the browser goes offline we say
  // so (the till keeps selling offline) and retry the load when back online.
  useEffect(() => {
    const goOnline = () => {
      setIsOnline(true);
      void loadAllData();
    };
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, [loadAllData]);

  if (loadError) {
    return (
      <div className="flex-1 min-h-0 bg-surface text-on-surface flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-surface-container-highest/60 bg-surface-container p-6 space-y-4 text-center shadow-sm">
          <ServerOff className="w-10 h-10 mx-auto text-warning" aria-hidden="true" />
          <h1 className="font-headline text-xl font-bold text-on-surface">Back-office indisponible</h1>
          <p className="text-sm text-on-surface-variant">
            Le back-office nécessite le serveur. La caisse continue hors-ligne.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <a
              href="/"
              className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold inline-flex items-center"
            >
              Aller à la caisse
            </a>
            <button
              type="button"
              onClick={() => void loadAllData()}
              className="min-h-[44px] px-4 rounded-xl bg-surface-container-high border border-surface-container-highest/60 text-on-surface text-xs font-bold inline-flex items-center"
            >
              Réessayer
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {!isOnline && (
        <div
          role="status"
          className="px-4 py-2.5 bg-warning/15 border-b border-warning/30 text-warning text-xs font-bold flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center shrink-0"
        >
          <span>Le back-office nécessite le serveur. La caisse continue hors-ligne.</span>
          <a href="/" className="underline underline-offset-2">
            Aller à la caisse
          </a>
        </div>
      )}
      <React.Suspense
      fallback={
        <div className="p-8 text-sm text-on-surface-variant bg-surface min-h-screen">Chargement du back-office…</div>
      }
    >
      <Backoffice
        customers={customers}
        containerTypes={containerTypes}
        activeSession={activeSession}
        capabilities={capabilities}
        onRefreshData={loadAllData}
        onPrintReceipt={(saleId: string) => setPrintReceiptSaleId(saleId)}
        onPrintInvoice={(saleId: string) => setPrintInvoiceSaleId(saleId)}
        onPrintDeliveryNote={(saleId: string) => setPrintDeliveryNoteSaleId(saleId)}
      />
      <ReceiptPrintModal
        isOpen={Boolean(printReceiptSaleId)}
        onClose={() => setPrintReceiptSaleId(null)}
        saleId={printReceiptSaleId}
      />
      <InvoicePrintModal
        isOpen={Boolean(printInvoiceSaleId)}
        onClose={() => setPrintInvoiceSaleId(null)}
        saleId={printInvoiceSaleId}
      />
      <DeliveryNotePrintModal
        isOpen={Boolean(printDeliveryNoteSaleId)}
        onClose={() => setPrintDeliveryNoteSaleId(null)}
        saleId={printDeliveryNoteSaleId}
      />
      </React.Suspense>
    </>
  );
};
