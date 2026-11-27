import React, { useCallback, useEffect, useState } from 'react';
import type { ContainerType, Customer, RegisterSession, SkuCatalogItem } from '../../types/index.js';
import { mapCatalogSkus } from '../../utils/catalogV2.js';
import { setCachedShopInfo } from '../../services/shopInfo.js';
import { fetchCapabilities, type Capabilities } from '../../services/capabilities.js';
import { ReceiptPrintModal } from '../shared/ReceiptPrintModal.js';
import { InvoicePrintModal } from '../shared/InvoicePrintModal.js';
import { DeliveryNotePrintModal } from '../shared/DeliveryNotePrintModal.js';

const Backoffice = React.lazy(() =>
  import('./Backoffice.js').then(module => ({ default: module.Backoffice }))
);

export const BackofficeApp: React.FC = () => {
  const [skus, setSkus] = useState<SkuCatalogItem[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [containerTypes, setContainerTypes] = useState<ContainerType[]>([]);
  const [activeSession, setActiveSession] = useState<RegisterSession | null>(null);
  const [printReceiptSaleId, setPrintReceiptSaleId] = useState<string | null>(null);
  const [printInvoiceSaleId, setPrintInvoiceSaleId] = useState<string | null>(null);
  const [printDeliveryNoteSaleId, setPrintDeliveryNoteSaleId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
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
      const [catalogueRes, customersRes, containersRes, sessionRes, shopRes] = await Promise.all([
        fetch('/api/catalog-v2/products?active=all&limit=10000'),
        fetch('/api/customers'),
        fetch('/api/containers'),
        fetch('/api/register/current?counter_name=Countertop'),
        fetch('/api/settings/shop')
      ]);
      if (catalogueRes.ok) setSkus(mapCatalogSkus(await catalogueRes.json()));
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

  if (loadError) {
    return (
      <div className="p-6 text-sm text-error bg-surface min-h-screen">
        {loadError}
        <button type="button" onClick={() => void loadAllData()} className="ml-3 underline font-bold">
          Réessayer
        </button>
      </div>
    );
  }

  return (
    <React.Suspense
      fallback={
        <div className="p-8 text-sm text-on-surface-variant bg-surface min-h-screen">Chargement du back-office…</div>
      }
    >
      <Backoffice
        skus={skus}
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
  );
};
