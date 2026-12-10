import React, { useState, useEffect, useMemo } from 'react';
import { 
  X, 
  ShoppingBag, 
  Plus, 
  Trash2, 
  AlertCircle, 
  CheckCircle2,
  Banknote,
  Landmark,
  FileCheck2,
  ArrowRightLeft,
  CreditCard,
  Layers
} from 'lucide-react';
import type { Supplier, SkuCatalogItem, TaxProfile } from '../../types/index.js';
import { useBackButton } from '../../utils/backButton.js';
import { DateInput } from '../shared/DateInput.js';
import { NumericInput } from '../shared/NumericInput.js';
import { TUNISIAN_BANKS } from '../shared/TraitePrintModal.js';
import { computeLineTax } from '../../../shared/tax.js';
import { roundMoney } from '../../utils/formatters.js';
import { useModuleSurface } from '../../hooks/useModuleSurface.js';
import { useEnabledModules } from '../../hooks/useEnabledModules.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { SkuSearchSelect } from './SkuSearchSelect.js';

export interface PurchaseLineItem {
  id: string;
  item_id: string;
  quantity: number;
  unit_cost: number;
  /** Real lot received; required when the SKU tracks lots. */
  lot_code?: string;
  expiry_date?: string;
  /** One serial/IMEI per line, required when the SKU tracks serials. */
  serial_numbers?: string;
  /** Explicit line override. Empty means item default, then the purchase profile. */
  tax_profile_id?: string | null;
  /** Selected server-search row; keeps the SKU default tax profile without a full preload. */
  sku?: SkuCatalogItem | null;
}

interface CreatePurchaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  suppliers: Supplier[];
  initialSupplierId?: string | null;
}

function parseSerialNumbers(raw?: string): string[] {
  return String(raw || '')
    .split(/[\n,;]+/)
    .map(value => value.trim())
    .filter(Boolean);
}

export const CreatePurchaseModal: React.FC<CreatePurchaseModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  suppliers,
  initialSupplierId
}) => {
  const [supplierId, setSupplierId] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentDateTouched, setPaymentDateTouched] = useState(false);
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  const [hasInvoice, setHasInvoice] = useState(true);
  
  // Payment Mode & Multi-Tender States
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'CHEQUE' | 'TRAITE' | 'VIREMENT' | 'CREDIT' | 'SPLIT'>('CASH');
  const [cashPaid, setCashPaid] = useState<number>(0);
  const [checkPaid, setCheckPaid] = useState<number>(0);
  const [checkNumber, setCheckNumber] = useState('');
  const [checkBank, setCheckBank] = useState('BIAT');
  const [checkDueDate, setCheckDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [traitePaid, setTraitePaid] = useState<number>(0);
  const [traiteNumber, setTraiteNumber] = useState('');
  const [traiteBank, setTraiteBank] = useState('BIAT');
  const [traiteDueDate, setTraiteDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });
  const [transferPaid, setTransferPaid] = useState<number>(0);
  const [transferReference, setTransferReference] = useState('');
  const [transferBank, setTransferBank] = useState('BIAT');

  const [items, setItems] = useState<PurchaseLineItem[]>([
    {
      id: '1',
      item_id: '',
      quantity: 1,
      unit_cost: 0,
      tax_profile_id: ''
    }
  ]);
  const [taxProfiles, setTaxProfiles] = useState<TaxProfile[]>([]);
  const [taxProfileId, setTaxProfileId] = useState('');
  const [shopDefaultTaxProfileId, setShopDefaultTaxProfileId] = useState('');
  const [taxLoading, setTaxLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdPurchase, setCreatedPurchase] = useState<any | null>(null);
  const [rsCertificate, setRsCertificate] = useState<any | null>(null);
  const [rsError, setRsError] = useState<string | null>(null);
  const [generatingRs, setGeneratingRs] = useState(false);
  const { active: tejEnabled } = useModuleSurface('tej_withholding.purchase-certificate');
  const [enabledModules] = useEnabledModules();
  const instrumentsEnabled = enabledModules.includes('commercial_paper');

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  // Initialize or reset on open
  useEffect(() => {
    if (isOpen) {
      setError(null);
      setCreatedPurchase(null);
      setRsCertificate(null);
      setRsError(null);
      setGeneratingRs(false);
      setSupplierId(initialSupplierId || (suppliers.length > 0 ? suppliers[0].id : ''));
      setPurchaseDate(new Date().toISOString().slice(0, 10));
      setPaymentDate(new Date().toISOString().slice(0, 10));
      setPaymentDateTouched(false);
      setSupplierInvoiceNumber('');
      setHasInvoice(true);
      setPaymentMethod('CASH');
      setCashPaid(0);
      setCheckPaid(0);
      setCheckNumber('');
      setCheckBank('BIAT');
      setCheckDueDate(new Date().toISOString().slice(0, 10));
      setTraitePaid(0);
      setTraiteNumber('');
      setTraiteBank('BIAT');
      const d = new Date();
      d.setDate(d.getDate() + 30);
      setTraiteDueDate(d.toISOString().slice(0, 10));
      setTransferPaid(0);
      setTransferReference('');
      setTransferBank('BIAT');

      // Picker rows start empty: the catalogue is searched, never preloaded.
      setItems([
        {
          id: Math.random().toString(),
          item_id: '',
          quantity: 1,
          unit_cost: 0,
          tax_profile_id: '',
          sku: null
        }
      ]);
    }
  }, [isOpen, initialSupplierId, suppliers]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const loadTaxProfiles = async () => {
      setTaxLoading(true);
      try {
        const [profilesRes, shopRes] = await Promise.all([
          fetch('/api/tax/profiles?applies_to=PURCHASE&active=1'),
          fetch('/api/settings/shop')
        ]);
        if (cancelled) return;
        let profiles: TaxProfile[] = [];
        if (profilesRes.ok) {
          const data = await profilesRes.json();
          if (Array.isArray(data)) profiles = data;
        }
        let defaultId = '';
        if (shopRes.ok) {
          const shop = await shopRes.json();
          defaultId = shop.default_purchase_tax_profile_id || '';
        }
        if (cancelled) return;
        setTaxProfiles(profiles);
        setShopDefaultTaxProfileId(defaultId);
        const selected =
          profiles.find(profile => profile.id === defaultId)?.id ||
          profiles[0]?.id ||
          '';
        setTaxProfileId(selected);
      } catch {
        if (!cancelled) {
          setTaxProfiles([]);
          setTaxProfileId('');
        }
      } finally {
        if (!cancelled) setTaxLoading(false);
      }
    };

    void loadTaxProfiles();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Supplier default wins over the shop default; an explicit header choice is
  // kept until the supplier changes.
  useEffect(() => {
    if (!isOpen) return;
    const supplier = suppliers.find(item => item.id === supplierId);
    const preferred =
      supplier?.default_purchase_tax_profile_id ||
      shopDefaultTaxProfileId ||
      taxProfiles[0]?.id ||
      '';
    setTaxProfileId(preferred);
  }, [isOpen, supplierId, suppliers, shopDefaultTaxProfileId, taxProfiles]);

  const resolveLineProfile = (item: PurchaseLineItem): TaxProfile | null => {
    if (item.tax_profile_id) {
      const explicit = taxProfiles.find(profile => profile.id === item.tax_profile_id);
      if (explicit) return explicit;
    }
    const masterProfileId = item.sku?.purchase_tax_profile_id;
    if (masterProfileId) {
      const masterProfile = taxProfiles.find(profile => profile.id === masterProfileId);
      if (masterProfile) return masterProfile;
    }
    return taxProfiles.find(profile => profile.id === taxProfileId) || null;
  };

  const purchaseTax = useMemo(() => {
    if (!hasInvoice) {
      const subtotal = roundMoney(items.reduce(
        (sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unit_cost) || 0),
        0
      ));
      return { subtotal, tva: 0, other: 0, total: subtotal };
    }
    const headerProfile = taxProfiles.find(item => item.id === taxProfileId);
    const headerActive = (headerProfile?.components || []).filter(
      component => component.active !== 0
    );
    const fixed = headerActive.filter(component => component.calc_type === 'FIXED');

    let subtotal = 0;
    let tva = 0;
    let other = 0;

    for (const item of items) {
      const profile = resolveLineProfile(item);
      const active = (profile?.components || []).filter(component => component.active !== 0);
      const percent = active.filter(
        component => component.calc_type !== 'FIXED' && component.price_includes === 0
      );
      const lineHt = roundMoney((Number(item.quantity) || 0) * (Number(item.unit_cost) || 0));
      const line = computeLineTax(lineHt, percent, purchaseDate);
      subtotal = roundMoney(subtotal + line.net);
      for (const component of line.components) {
        if (component.kind === 'VAT') {
          tva = roundMoney(tva + component.amount);
        } else {
          other = roundMoney(other + component.amount);
        }
      }
    }

    for (const component of fixed) {
      if (component.effective_from && purchaseDate < component.effective_from) continue;
      if (component.effective_to && purchaseDate > component.effective_to) continue;
      other = roundMoney(other + (Number(component.fixed_amount) || 0));
    }

    return {
      subtotal,
      tva,
      other,
      total: roundMoney(subtotal + tva + other)
    };
  }, [items, purchaseDate, taxProfileId, taxProfiles, hasInvoice]);

  const totalAmount = purchaseTax.total;

  const totalPaid = useMemo(() => {
    return Number(cashPaid || 0) + Number(checkPaid || 0) + Number(traitePaid || 0) + Number(transferPaid || 0);
  }, [cashPaid, checkPaid, traitePaid, transferPaid]);

  const remainingDebt = useMemo(() => {
    return Math.max(0, totalAmount - totalPaid);
  }, [totalAmount, totalPaid]);

  useEffect(() => {
    if (!isOpen) return;
    if (paymentMethod === 'CASH') setCashPaid(totalAmount);
    else if (paymentMethod === 'CHEQUE') setCheckPaid(totalAmount);
    else if (paymentMethod === 'TRAITE') setTraitePaid(totalAmount);
    else if (paymentMethod === 'VIREMENT') setTransferPaid(totalAmount);
    else if (paymentMethod === 'CREDIT') {
      setCashPaid(0);
      setCheckPaid(0);
      setTraitePaid(0);
      setTransferPaid(0);
    }
  }, [isOpen, paymentMethod, totalAmount]);

  const handleSelectPaymentMethod = (m: 'CASH' | 'CHEQUE' | 'TRAITE' | 'VIREMENT' | 'CREDIT' | 'SPLIT') => {
    setPaymentMethod(m);
    if (m === 'CASH') {
      setCashPaid(totalAmount);
      setCheckPaid(0);
      setTraitePaid(0);
      setTransferPaid(0);
    } else if (m === 'CHEQUE') {
      setCheckPaid(totalAmount);
      setCashPaid(0);
      setTraitePaid(0);
      setTransferPaid(0);
    } else if (m === 'TRAITE') {
      setTraitePaid(totalAmount);
      setCashPaid(0);
      setCheckPaid(0);
      setTransferPaid(0);
    } else if (m === 'VIREMENT') {
      setTransferPaid(totalAmount);
      setCashPaid(0);
      setCheckPaid(0);
      setTraitePaid(0);
    } else if (m === 'CREDIT') {
      setCashPaid(0);
      setCheckPaid(0);
      setTraitePaid(0);
      setTransferPaid(0);
    }
  };

  const selectedSupplier = useMemo(() => {
    return suppliers.find(s => s.id === supplierId);
  }, [suppliers, supplierId]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  const handleAddItem = () => {
    setItems(prev => [
      ...prev,
      {
        id: Math.random().toString(),
        item_id: '',
        quantity: 1,
        unit_cost: 0,
        tax_profile_id: '',
        sku: null
      }
    ]);
  };

  const handleRemoveItem = (id: string) => {
    if (items.length <= 1) return;
    setItems(prev => prev.filter(item => item.id !== id));
  };

  const handleItemSelect = (id: string, selectedSku: SkuCatalogItem | null) => {
    setItems(prev => prev.map(item => {
      if (item.id !== id) return item;
      const defaultCost = selectedSku && (selectedSku.cost_reference || 0) > 0
        ? (selectedSku.cost_reference || 0)
        : item.unit_cost;
      return {
        ...item,
        item_id: selectedSku?.id || '',
        unit_cost: defaultCost,
        tax_profile_id: '',
        lot_code: '',
        expiry_date: '',
        serial_numbers: '',
        sku: selectedSku
      };
    }));
  };

  const handleLotCodeChange = (id: string, lotCode: string) => {
    setItems(prev => prev.map(item =>
      item.id === id ? { ...item, lot_code: lotCode } : item
    ));
  };

  const handleLotExpiryChange = (id: string, expiryDate: string) => {
    setItems(prev => prev.map(item =>
      item.id === id ? { ...item, expiry_date: expiryDate } : item
    ));
  };

  const handleSerialNumbersChange = (id: string, serialNumbers: string) => {
    setItems(prev => prev.map(item =>
      item.id === id ? { ...item, serial_numbers: serialNumbers } : item
    ));
  };

  const handleLineTaxProfileChange = (id: string, profileId: string) => {
    setItems(prev => prev.map(item =>
      item.id === id ? { ...item, tax_profile_id: profileId || '' } : item
    ));
  };

  const handleQuantityChange = (id: string, qty: number) => {
    setItems(prev => prev.map(item => item.id === id ? { ...item, quantity: qty } : item));
  };

  const handleUnitCostChange = (id: string, cost: number) => {
    setItems(prev => prev.map(item => item.id === id ? { ...item, unit_cost: cost } : item));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!supplierId) {
      setError('Veuillez sélectionner un fournisseur.');
      return;
    }

    if (items.length === 0) {
      setError('Au moins un article est requis.');
      return;
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.item_id) {
        setError(`La ligne #${i + 1} n'a aucune matière/produit sélectionné.`);
        return;
      }
      if (it.quantity <= 0) {
        setError(`La quantité de la ligne #${i + 1} doit être supérieure à 0.`);
        return;
      }
      if (it.unit_cost < 0) {
        setError(`Le coût unitaire de la ligne #${i + 1} ne peut pas être négatif.`);
        return;
      }
      if (it.sku?.track_lots === 1 && !String(it.lot_code || '').trim()) {
        setError(`Le numéro de lot est obligatoire pour la ligne #${i + 1} (${it.sku.product_name}).`);
        return;
      }
      if (it.sku?.track_serials === 1) {
        const serials = parseSerialNumbers(it.serial_numbers);
        const expected = Math.round(Number(it.quantity));
        if (Math.abs(Number(it.quantity) - expected) > 0.0005) {
          setError(`La ligne #${i + 1} (${it.sku.product_name}) se réceptionne en unités entières.`);
          return;
        }
        if (serials.length !== expected) {
          setError(
            `Ligne #${i + 1} (${it.sku.product_name}): ${serials.length} série(s) pour ${expected} unité(s).`
          );
          return;
        }
        if (new Set(serials).size !== serials.length) {
          setError(`Ligne #${i + 1}: un numéro de série est répété.`);
          return;
        }
      }
    }

    const totalPaidVal = (Number(cashPaid) || 0) + (Number(checkPaid) || 0) + (Number(traitePaid) || 0) + (Number(transferPaid) || 0);
    if (totalPaidVal > totalAmount + 0.001) {
      setError(`Le montant total payé (${totalPaidVal.toFixed(3)} DT) dépasse le montant total (${totalAmount.toFixed(3)} DT).`);
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        supplier_id: supplierId,
        date: purchaseDate ? new Date(purchaseDate).toISOString() : new Date().toISOString(),
        payment_date: paymentDate ? new Date(paymentDate).toISOString() : undefined,
        supplier_invoice_number: hasInvoice ? supplierInvoiceNumber.trim() || undefined : undefined,
        has_invoice: hasInvoice ? 1 : 0,
        notes: '',
        payment_method: paymentMethod,
        tax_profile_id: hasInvoice ? taxProfileId : null,
        cash_paid: Number(cashPaid) || 0,
        check_paid: Number(checkPaid) || 0,
        traite_paid: Number(traitePaid) || 0,
        transfer_paid: Number(transferPaid) || 0,
        check_number: Number(checkPaid) > 0 ? checkNumber.trim() || undefined : undefined,
        check_bank: Number(checkPaid) > 0 ? checkBank.trim() || undefined : undefined,
        check_due_date: Number(checkPaid) > 0 ? checkDueDate || undefined : undefined,
        traite_number: Number(traitePaid) > 0 ? traiteNumber.trim() || undefined : undefined,
        traite_bank: Number(traitePaid) > 0 ? traiteBank.trim() || undefined : undefined,
        traite_due_date: Number(traitePaid) > 0 ? traiteDueDate || undefined : undefined,
        transfer_reference: Number(transferPaid) > 0 ? transferReference.trim() || undefined : undefined,
        transfer_bank: Number(transferPaid) > 0 ? transferBank.trim() || undefined : undefined,
        items: items.map(it => ({
          sku_id: it.item_id,
          quantity: Number(it.quantity),
          unit_cost: Number(it.unit_cost),
          lot_code: it.sku?.track_lots === 1 ? String(it.lot_code || '').trim() : undefined,
          expiry_date: it.sku?.track_lots === 1 ? (it.expiry_date || undefined) : undefined,
          serial_numbers: it.sku?.track_serials === 1 ? parseSerialNumbers(it.serial_numbers) : undefined,
          tax_profile_id: hasInvoice ? it.tax_profile_id || undefined : undefined
        }))
      };

      const res = await fetch('/api/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Échec de l'enregistrement de l'achat");
      }

      const created = await res.json().catch(() => null);
      if (created?.id) {
        setCreatedPurchase(created);
      } else {
        onSuccess();
        onClose();
      }
    } catch (err: any) {
      setError(err.message || "Erreur lors de l'enregistrement de la réception d'achat");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGenerateRsCertificate = async () => {
    if (!createdPurchase?.id || !tejEnabled) return;
    setGeneratingRs(true);
    setRsError(null);
    try {
      const res = await fetch(`/api/withholding/from-purchase/${createdPurchase.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation_date: paymentDate || purchaseDate })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const details = Array.isArray(data.details) && data.details.length > 0
          ? ` ${data.details.join(' ')}`
          : '';
        throw new Error(`${data.error || 'Génération du certificat RS impossible.'}${details}`);
      }
      setRsCertificate(data);
    } catch (err: any) {
      setRsError(err.message || 'Génération du certificat RS impossible.');
    } finally {
      setGeneratingRs(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container rounded-2xl shadow-2xl max-w-3xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-surface-container-highest/60 bg-surface-container-high/50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-primary/20 text-primary flex items-center justify-center">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-on-surface">Enregistrer une Réception Fournisseur</h3>
              <p className="text-pos-badge text-on-surface-variant">
                Réception de marchandises : matières premières ou produits revente avec mise à jour immédiate du stock
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              if (createdPurchase) onSuccess();
              onClose();
            }}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {createdPurchase ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 text-sm">
            <div className="rounded-xl border border-success/30 bg-success/10 p-4 space-y-1">
              <div className="flex items-center gap-2 font-bold text-success">
                <CheckCircle2 className="w-5 h-5" />
                Achat enregistré
              </div>
              <p className="text-on-surface">
                {createdPurchase.purchase_number}
                {createdPurchase.supplier_invoice_number
                  ? ` · Facture ${createdPurchase.supplier_invoice_number}`
                  : ''}
              </p>
              <p className="font-mono text-on-surface-variant">
                Total TTC : {Number(createdPurchase.total_amount || 0).toFixed(3)} DT
              </p>
            </div>

            {tejEnabled && (rsCertificate ? (
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-4 space-y-1">
                <div className="font-bold text-sky-300">Certificat RS créé en brouillon</div>
                <p className="font-mono text-on-surface">{rsCertificate.certificate_number}</p>
                <p className="text-on-surface-variant">
                  Retenue {Number(rsCertificate.withheld_amount || 0).toFixed(3)} DT ·
                  Net {Number(rsCertificate.net_amount || 0).toFixed(3)} DT
                </p>
                <p className="text-[11px] text-on-surface-variant">
                  Retrouvez-le dans l’onglet TEJ pour vérification avant dépôt.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-surface-container-highest/60 bg-surface-container-high/40 p-4 space-y-2">
                <p className="font-bold text-on-surface">Certificat de retenue à la source</p>
                <p className="text-xs text-on-surface-variant">
                  Génère un brouillon TEJ à partir de cette facture et des valeurs TEJ de la fiche fournisseur.
                </p>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Date de paiement / opération</label>
                  <DateInput
                    value={paymentDate}
                    onChange={value => setPaymentDate(value)}
                    valueFormat="ISO"
                    className="w-full min-h-[44px]"
                  />
                </div>
                {rsError && (
                  <div className="rounded-lg border border-error/30 bg-error/10 p-2 text-xs text-error">
                    {rsError}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void handleGenerateRsCertificate()}
                  disabled={generatingRs}
                  className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold"
                >
                  <FileCheck2 className="w-4 h-4" />
                  {generatingRs ? 'Génération...' : 'Générer le certificat RS'}
                </button>
              </div>
            ))}

            <div className="flex justify-end gap-2 pt-2 border-t border-surface-container-highest/60">
              <button
                type="button"
                onClick={() => {
                  onSuccess();
                  onClose();
                }}
                className="min-h-[44px] px-4 rounded-xl bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-xs font-bold text-on-surface"
              >
                Fermer
              </button>
            </div>
          </div>
        ) : (
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
          {error && (
            <div className="p-3 bg-error-container/40 border border-error/40 rounded-xl flex items-center gap-2.5 text-error">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="font-semibold">{error}</span>
            </div>
          )}

          {/* Top Bar: Supplier, Date, Notes */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="font-bold text-on-surface-variant block mb-1">
                Fournisseur <span className="text-error">*</span>
              </label>
              <select
                required
                value={supplierId}
                onChange={e => setSupplierId(e.target.value)}
                className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 rounded-xl text-xs font-semibold text-on-surface focus:ring-1 focus:ring-primary focus:outline-none min-h-[44px]"
              >
                <option value="">-- Choisir un Fournisseur --</option>
                {suppliers.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.phone ? `(${s.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-bold text-on-surface-variant block mb-1">
                Date d'achat <span className="text-error">*</span>
              </label>
              <DateInput
                required
                value={purchaseDate}
                onChange={value => {
                  setPurchaseDate(value);
                  if (!paymentDateTouched) setPaymentDate(value);
                }}
                valueFormat="ISO"
                className="w-full min-h-[44px]"
              />
            </div>

            <div>
              <label className="font-bold text-on-surface-variant block mb-1">N° Facture / Référence</label>
              <input
                type="text"
                placeholder={hasInvoice ? 'ex: Facture #8841' : 'Aucune facture fournisseur'}
                value={supplierInvoiceNumber}
                onChange={e => setSupplierInvoiceNumber(e.target.value)}
                disabled={!hasInvoice}
                className="w-full px-3 py-2 bg-surface-container-high border border-surface-container-highest/60 rounded-xl text-xs text-on-surface focus:ring-1 focus:ring-primary focus:outline-none min-h-[44px] disabled:opacity-50"
              />
            </div>
          </div>

          <div className="rounded-xl border border-surface-container-highest/60 bg-surface-container-high p-3 space-y-2">
            <div className="font-bold text-on-surface">Type d’achat</div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setHasInvoice(true)}
                className={`min-h-[44px] px-3 rounded-xl border font-bold ${hasInvoice ? 'bg-primary/15 text-primary border-primary/30' : 'bg-surface-container-low border-surface-container-highest/60 text-on-surface-variant'}`}
              >
                Achat avec facture
              </button>
              <button
                type="button"
                onClick={() => setHasInvoice(false)}
                className={`min-h-[44px] px-3 rounded-xl border font-bold ${!hasInvoice ? 'bg-warning/15 text-warning border-warning/30' : 'bg-surface-container-low border-surface-container-highest/60 text-on-surface-variant'}`}
              >
                Achat sans facture
              </button>
            </div>
            <p className="text-[10px] text-on-surface-variant">
              {hasInvoice
                ? 'Stock facturé : TVA/FODEC/RS selon le profil d’achat, retour fournisseur AVF.'
                : 'Stock libre : le prix complet est le coût, aucune TVA/FODEC/RS, retour interne RET (pas d’AVF).'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-on-surface-variant block mb-1">
                Date de paiement
              </label>
              <DateInput
                value={paymentDate}
                onChange={value => {
                  setPaymentDate(value);
                  setPaymentDateTouched(true);
                }}
                valueFormat="ISO"
                className="w-full min-h-[44px]"
              />
              <p className="mt-1 text-[10px] text-on-surface-variant">
                Par défaut la date d'achat. Utilisée comme date d'opération du certificat RS.
              </p>
            </div>
          </div>

          {/* Line Items Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-on-surface-variant uppercase tracking-wider text-xs">
                Articles réceptionnés ({items.length})
              </span>
              <button
                type="button"
                onClick={handleAddItem}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary/15 text-primary hover:bg-primary/25 rounded-xl font-bold text-xs transition-colors border border-primary/30 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Ajouter un article
              </button>
            </div>

            <div className="border border-surface-container-highest/60 rounded-xl overflow-hidden bg-surface-container-high/40">
              <div className="overflow-x-auto max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold text-pos-caption uppercase sticky top-0">
                    <tr>
                      <th className="py-2.5 px-3">Article / Matière</th>
                      <th className="py-2.5 px-3 w-24 text-right">Quantité</th>
                      <th className="py-2.5 px-3 w-28 text-right">Coût Unit. (DT)</th>
                      <th className="py-2.5 px-3 w-24 text-right">Total HT</th>
                      <th className="py-2.5 px-3 w-10 text-center"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-container-highest/40 bg-surface-container">
                    {items.map((item, itemIndex) => {
                      const lineTotal = (Number(item.quantity) || 0) * (Number(item.unit_cost) || 0);

                      return (
                        <tr key={item.id} className="hover:bg-surface-container-high/50 transition-colors">
                          <td className="p-2">
                            <SkuSearchSelect
                              value={item.item_id}
                              ariaLabel={`Article de la ligne ${itemIndex + 1}`}
                              onChange={sku => handleItemSelect(item.id, sku)}
                            />
                            <select
                              aria-label={`Profil fiscal de la ligne ${itemIndex + 1}`}
                              value={item.tax_profile_id || ''}
                              onChange={e => handleLineTaxProfileChange(item.id, e.target.value)}
                              className="mt-1 w-full px-2 py-1 border border-surface-container-highest/60 rounded-lg text-[10px] font-semibold text-on-surface-variant bg-surface-container-high/70"
                            >
                              <option value="">Profil automatique (article / achat)</option>
                              {taxProfiles.map(profile => (
                                <option key={profile.id} value={profile.id}>
                                  {profile.code} — {profile.label}
                                </option>
                              ))}
                            </select>
                            {item.sku?.track_lots === 1 && (
                              <div className="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-1">
                                <input
                                  type="text"
                                  aria-label={`Numéro de lot de la ligne ${itemIndex + 1}`}
                                  placeholder="N° de lot *"
                                  value={item.lot_code || ''}
                                  onChange={e => handleLotCodeChange(item.id, e.target.value)}
                                  className="w-full min-h-[36px] px-2 py-1 border border-info/40 rounded-lg text-[10px] font-mono font-bold text-on-surface bg-info/5"
                                />
                                <DateInput
                                  aria-label={`Péremption du lot de la ligne ${itemIndex + 1}`}
                                  value={item.expiry_date || ''}
                                  onChange={value => handleLotExpiryChange(item.id, value)}
                                  valueFormat="ISO"
                                  className="min-h-[36px] text-[10px] font-mono"
                                />
                              </div>
                            )}
                            {item.sku?.track_serials === 1 && (
                              <div className="mt-1">
                                <textarea
                                  rows={2}
                                  aria-label={`Numéros de série de la ligne ${itemIndex + 1}`}
                                  placeholder={`N° de série / IMEI — un par ligne (${Math.max(0, Math.round(Number(item.quantity) || 0))} attendu(s))`}
                                  value={item.serial_numbers || ''}
                                  onChange={e => handleSerialNumbersChange(item.id, e.target.value)}
                                  className="w-full px-2 py-1.5 border border-tertiary/40 rounded-lg text-[10px] font-mono text-on-surface bg-tertiary/5"
                                />
                                <p className="mt-0.5 text-[10px] text-on-surface-variant">
                                  {parseSerialNumbers(item.serial_numbers).length} / {Math.max(0, Math.round(Number(item.quantity) || 0))} série(s)
                                </p>
                              </div>
                            )}
                          </td>

                          <td className="p-2">
                            <NumericInput
                              min={0.001}
                              step="any"
                              required
                              aria-label={`Quantité ligne ${itemIndex + 1}`}
                              value={item.quantity}
                              onValueChange={n => handleQuantityChange(item.id, n)}
                              className="w-full px-2 py-1.5 border border-surface-container-highest/60 rounded-lg text-xs font-mono text-right bg-surface-container-high text-on-surface"
                            />
                          </td>

                          <td className="p-2">
                            <NumericInput
                              min={0}
                              step="0.001"
                              required
                              aria-label={`Coût unitaire ligne ${itemIndex + 1}`}
                              value={item.unit_cost}
                              onValueChange={n => handleUnitCostChange(item.id, n)}
                              className="w-full px-2 py-1.5 border border-surface-container-highest/60 rounded-lg text-xs font-mono text-right bg-surface-container-high text-on-surface"
                            />
                          </td>

                          <td className="p-2 text-right font-mono font-bold text-on-surface">
                            {Number(lineTotal || 0).toFixed(3)}
                          </td>

                          <td className="p-2 text-center">
                            {items.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveItem(item.id)}
                                className="min-h-[44px] min-w-[44px] flex items-center justify-center p-1 text-on-surface-variant hover:text-error rounded hover:bg-surface-container-high transition-colors cursor-pointer"
                                title="Supprimer la ligne"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Payment & Debt Section */}
          <div className="bg-surface-container-high border border-surface-container-highest/60 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-container-highest/60 pb-3">
              <span className="font-bold text-on-surface-variant uppercase tracking-wider text-xs">
                Règlement Fournisseur
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectPaymentMethod('CASH')}
                  className="px-2.5 py-1 bg-success/60 hover:bg-success/60 text-success border border-success/30 rounded-lg font-bold text-xs transition-colors cursor-pointer"
                >
                  Tout en espèces
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectPaymentMethod('CREDIT')}
                  className="px-2.5 py-1 bg-warning/60 hover:bg-warning/60 text-warning border border-warning/30 rounded-lg font-bold text-xs transition-colors cursor-pointer"
                >
                  À crédit total (0 DT)
                </button>
              </div>
            </div>

            {/* Payment Method Selector */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              <button
                type="button"
                onClick={() => handleSelectPaymentMethod('CASH')}
                className={`py-2 px-2 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 transition-all border ${
                  paymentMethod === 'CASH'
                    ? 'bg-primary text-on-primary border-primary shadow-[0_0_12px_rgba(78,222,163,0.3)]'
                    : 'bg-surface-container hover:bg-surface-container-highest text-on-surface-variant hover:text-on-surface border-surface-container-highest/60'
                }`}
              >
                <Banknote className="w-4 h-4" />
                <span>Espèces</span>
              </button>
              {instrumentsEnabled && (
                <>
                  <button
                    type="button"
                    onClick={() => handleSelectPaymentMethod('CHEQUE')}
                    className={`py-2 px-2 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 transition-all border ${
                      paymentMethod === 'CHEQUE'
                        ? 'bg-primary text-on-primary border-primary shadow-[0_0_12px_rgba(78,222,163,0.3)]'
                        : 'bg-surface-container hover:bg-surface-container-highest text-on-surface-variant hover:text-on-surface border-surface-container-highest/60'
                    }`}
                  >
                    <Landmark className="w-4 h-4" />
                    <span>Chèque</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPaymentMethod('TRAITE')}
                    className={`py-2 px-2 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 transition-all border ${
                      paymentMethod === 'TRAITE'
                        ? 'bg-primary text-on-primary border-primary shadow-[0_0_12px_rgba(78,222,163,0.3)]'
                        : 'bg-surface-container hover:bg-surface-container-highest text-on-surface-variant hover:text-on-surface border-surface-container-highest/60'
                    }`}
                  >
                    <FileCheck2 className="w-4 h-4" />
                    <span>Traite</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPaymentMethod('VIREMENT')}
                    className={`py-2 px-2 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 transition-all border ${
                      paymentMethod === 'VIREMENT'
                        ? 'bg-primary text-on-primary border-primary shadow-[0_0_12px_rgba(78,222,163,0.3)]'
                        : 'bg-surface-container hover:bg-surface-container-highest text-on-surface-variant hover:text-on-surface border-surface-container-highest/60'
                    }`}
                  >
                    <ArrowRightLeft className="w-4 h-4" />
                    <span>Virement</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => handleSelectPaymentMethod('CREDIT')}
                className={`py-2 px-2 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 transition-all border ${
                  paymentMethod === 'CREDIT'
                    ? 'bg-primary text-on-primary border-primary shadow-[0_0_12px_rgba(78,222,163,0.3)]'
                    : 'bg-surface-container hover:bg-surface-container-highest text-on-surface-variant hover:text-on-surface border-surface-container-highest/60'
                }`}
              >
                <CreditCard className="w-4 h-4" />
                <span>Crédit</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectPaymentMethod('SPLIT')}
                className={`py-2 px-2 rounded-xl font-bold text-xs flex flex-col items-center justify-center gap-1 transition-all border ${
                  paymentMethod === 'SPLIT'
                    ? 'bg-primary text-on-primary border-primary shadow-[0_0_12px_rgba(78,222,163,0.3)]'
                    : 'bg-surface-container hover:bg-surface-container-highest text-on-surface-variant hover:text-on-surface border-surface-container-highest/60'
                }`}
              >
                <Layers className="w-4 h-4" />
                <span>Mixte</span>
              </button>
            </div>

            {/* Check Details Section */}
            {instrumentsEnabled && (paymentMethod === 'CHEQUE' || paymentMethod === 'SPLIT') && (
              <div className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                    <Landmark className="w-3.5 h-3.5 text-secondary" />
                    Chèque Fournisseur (Émis)
                  </span>
                  {paymentMethod === 'SPLIT' && (
                    <button
                      type="button"
                      onClick={() => {
                        const other = Number(cashPaid || 0) + Number(traitePaid || 0) + Number(transferPaid || 0);
                        setCheckPaid(Math.max(0, totalAmount - other));
                      }}
                      className="text-[10px] font-bold text-secondary bg-secondary/15 hover:bg-secondary/25 px-2 py-0.5 rounded transition-colors"
                    >
                      Solde restant
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Montant chèque</label>
                    <NumericInput
                      min={0}
                      step="0.001"
                      value={checkPaid}
                      onValueChange={setCheckPaid}
                      className="w-full px-2.5 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-lg text-xs font-mono font-bold text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">N° de chèque</label>
                    <input
                      type="text"
                      value={checkNumber}
                      onChange={e => setCheckNumber(e.target.value)}
                      placeholder="ex: 9876543"
                      className="w-full px-2.5 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-lg text-xs font-semibold text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Banque émettrice</label>
                    <select
                      value={checkBank}
                      onChange={e => setCheckBank(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-lg text-xs font-semibold text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      {TUNISIAN_BANKS.map(b => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                      <option value="Autre">Autre banque</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Échéance</label>
                    <DateInput
                      value={checkDueDate}
                      onChange={setCheckDueDate}
                      valueFormat="ISO"
                      className="w-full text-xs"
                      aria-label="Date d'échéance du chèque"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Traite Details Section */}
            {instrumentsEnabled && (paymentMethod === 'TRAITE' || paymentMethod === 'SPLIT') && (
              <div className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                    <FileCheck2 className="w-3.5 h-3.5 text-primary" />
                    Traite / Lettre de Change Fournisseur (Émise)
                  </span>
                  {paymentMethod === 'SPLIT' && (
                    <button
                      type="button"
                      onClick={() => {
                        const other = Number(cashPaid || 0) + Number(checkPaid || 0) + Number(transferPaid || 0);
                        setTraitePaid(Math.max(0, totalAmount - other));
                      }}
                      className="text-[10px] font-bold text-primary bg-primary/15 hover:bg-primary/25 px-2 py-0.5 rounded transition-colors"
                    >
                      Solde restant
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Montant traite</label>
                    <NumericInput
                      min={0}
                      step="0.001"
                      value={traitePaid}
                      onValueChange={setTraitePaid}
                      className="w-full px-2.5 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-lg text-xs font-mono font-bold text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">N° de traite</label>
                    <input
                      type="text"
                      value={traiteNumber}
                      onChange={e => setTraiteNumber(e.target.value)}
                      placeholder="ex: TR-2026-001"
                      className="w-full px-2.5 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-lg text-xs font-semibold text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Banque domiciliataire</label>
                    <select
                      value={traiteBank}
                      onChange={e => setTraiteBank(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-lg text-xs font-semibold text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      {TUNISIAN_BANKS.map(b => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                      <option value="Autre">Autre banque</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Échéance</label>
                    <DateInput
                      value={traiteDueDate}
                      onChange={setTraiteDueDate}
                      valueFormat="ISO"
                      className="w-full text-xs"
                      aria-label="Date d'échéance de la traite"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Virement Details Section */}
            {instrumentsEnabled && (paymentMethod === 'VIREMENT' || paymentMethod === 'SPLIT') && (
              <div className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                    <ArrowRightLeft className="w-3.5 h-3.5 text-primary" />
                    Virement Bancaire Fournisseur
                  </span>
                  {paymentMethod === 'SPLIT' && (
                    <button
                      type="button"
                      onClick={() => {
                        const other = Number(cashPaid || 0) + Number(checkPaid || 0) + Number(traitePaid || 0);
                        setTransferPaid(Math.max(0, totalAmount - other));
                      }}
                      className="text-[10px] font-bold text-primary bg-primary/15 hover:bg-primary/25 px-2 py-0.5 rounded transition-colors"
                    >
                      Solde restant
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Montant virement</label>
                    <NumericInput
                      min={0}
                      step="0.001"
                      value={transferPaid}
                      onValueChange={setTransferPaid}
                      className="w-full px-2.5 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-lg text-xs font-mono font-bold text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Réf. transaction / ordre</label>
                    <input
                      type="text"
                      value={transferReference}
                      onChange={e => setTransferReference(e.target.value)}
                      placeholder="ex: VIR-FOU-0042"
                      className="w-full px-2.5 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-lg text-xs font-semibold text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Banque</label>
                    <select
                      value={transferBank}
                      onChange={e => setTransferBank(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-lg text-xs font-semibold text-on-surface focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      {TUNISIAN_BANKS.map(b => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                      <option value="Autre">Autre banque</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Purchase tax profile & breakdown */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60">
                <label className="text-pos-badge uppercase font-bold text-on-surface-variant block mb-1">
                  Profil fiscal d’achat
                </label>
                <select
                  value={taxProfileId}
                  onChange={e => setTaxProfileId(e.target.value)}
                  disabled={taxLoading || !hasInvoice}
                  className="w-full px-2.5 py-1.5 bg-surface-container-high border border-surface-container-highest/60 rounded-lg text-xs font-semibold text-on-surface focus:outline-none focus:ring-1 focus:ring-primary min-h-[40px] disabled:opacity-50"
                >
                  <option value="">Aucun (sans taxe)</option>
                  {taxProfiles.map(profile => (
                    <option key={profile.id} value={profile.id}>
                      {profile.label} ({profile.code})
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[10px] text-on-surface-variant">
                  {hasInvoice
                    ? 'Les coûts saisis sont HT. Les taxes récupérables ne sont pas incorporées au coût du stock.'
                    : 'Achat sans facture : le prix saisi est le coût complet, sans TVA/FODEC/RS.'}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="bg-surface-container p-2 rounded-xl border border-surface-container-highest/60">
                  <span className="text-[10px] uppercase font-bold text-on-surface-variant block">Sous-total HT</span>
                  <span className="text-sm font-mono font-bold text-on-surface">{purchaseTax.subtotal.toFixed(3)}</span>
                </div>
                <div className="bg-surface-container p-2 rounded-xl border border-surface-container-highest/60">
                  <span className="text-[10px] uppercase font-bold text-on-surface-variant block">TVA</span>
                  <span className="text-sm font-mono font-bold text-on-surface">{purchaseTax.tva.toFixed(3)}</span>
                </div>
                <div className="bg-surface-container p-2 rounded-xl border border-surface-container-highest/60">
                  <span className="text-[10px] uppercase font-bold text-on-surface-variant block">Autres taxes</span>
                  <span className="text-sm font-mono font-bold text-on-surface">{purchaseTax.other.toFixed(3)}</span>
                </div>
              </div>
            </div>

            {/* Summary Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60">
                <span className="text-pos-badge uppercase font-bold text-on-surface-variant block">Total Facture Achat (TTC)</span>
                <span className="text-base font-mono font-black text-on-surface">
                  {totalAmount.toFixed(3)} <span className="text-xs font-normal text-on-surface-variant">DT</span>
                </span>
              </div>

              <div className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60">
                <label className="text-pos-badge uppercase font-bold text-on-surface-variant block mb-1">
                  Espèces versées (Comptant)
                </label>
                <div className="relative">
                  <NumericInput
                    min={0}
                    step="0.001"
                    value={cashPaid}
                    onValueChange={setCashPaid}
                    className="w-full px-2 py-1 bg-surface-container-high border border-surface-container-highest/60 rounded-lg font-mono font-bold text-success text-sm focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <span className="absolute right-2 top-1 text-on-surface-variant font-mono text-xs">DT</span>
                </div>
              </div>

              <div className="bg-surface-container p-3 rounded-xl border border-surface-container-highest/60">
                <span className="text-pos-badge uppercase font-bold text-on-surface-variant block">Reste Dû (Dette Fournisseur)</span>
                <span className={`text-base font-mono font-black ${remainingDebt > 0 ? 'text-error' : 'text-success'}`}>
                  {remainingDebt.toFixed(3)} <span className="text-xs font-normal text-on-surface-variant">DT</span>
                </span>
              </div>
            </div>

            {remainingDebt > 0 ? (
              <div className="p-2.5 bg-warning/30 border border-warning/30 rounded-xl flex items-center gap-2 text-warning text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 text-warning" />
                <span>
                  Une dette fournisseur de <strong>{remainingDebt.toFixed(3)} DT</strong> sera enregistrée pour{' '}
                  <strong className="text-on-surface">{selectedSupplier?.name || 'le fournisseur'}</strong>.
                </span>
              </div>
            ) : (
              <div className="p-2.5 bg-success/30 border border-success/30 rounded-xl flex items-center gap-2 text-success text-xs">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-success" />
                <span>Facture entièrement réglée. Aucune dette fournisseur créée.</span>
              </div>
            )}
          </div>
          </div>

          {/* Actions */}
          <div className="shrink-0 flex items-center justify-end gap-2.5 px-5 py-3 border-t border-surface-container-highest/60 bg-surface-container-high/50">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 text-xs font-bold bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 rounded-xl transition-colors cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting || taxLoading || totalAmount <= 0}
              className="min-h-[44px] px-5 py-2 bg-primary hover:bg-primary-hover disabled:opacity-50 text-on-primary font-bold rounded-xl shadow-xs transition-colors flex items-center gap-2 cursor-pointer"
            >
              {isSubmitting ? 'Enregistrement...' : 'Enregistrer la Réception'}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
};
