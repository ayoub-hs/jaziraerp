import React, { useState, useEffect, useRef, useMemo } from 'react';
import { X, AlertCircle, Package, Tag } from 'lucide-react';
import type { Customer, CartItem, RegisterSession, CommercialPaper, NegativeStockItem } from '../../types/index.js';
import { calculateCartTotals, validateSplitPayment, buildPaymentPayload, calculateContainersNeeded } from '../../utils/cart.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { getEnabledPaymentMethods } from '../../services/paymentMethods.js';
import { DEFAULT_SHOP_NAME } from '../../../shared/branding.js';
import type { PaymentMethod } from '../../../shared/paymentMethods.js';
import { formatMoney, roundMoney } from '../../utils/formatters.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { webUsbPrinter } from '../../services/hardware/webusb.js';
import { webBluetoothPrinter } from '../../services/hardware/webbluetooth.js';
import { nativeSppPrinter } from '../../services/hardware/nativeSpp.js';
import { registerBackHandler } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { DateInput } from './DateInput.js';
import { TUNISIAN_BANKS, TraitePrintModal } from './TraitePrintModal.js';
import { CheckPrintModal } from './CheckPrintModal.js';
import { TenderModeTabs } from './checkout/TenderModeTabs.js';
import { CashTenderSection } from './checkout/CashTenderSection.js';
import { CheckTenderSection } from './checkout/CheckTenderSection.js';
import { TraiteTenderSection } from './checkout/TraiteTenderSection.js';
import { TransferTenderSection } from './checkout/TransferTenderSection.js';
import { CardTenderSection } from './checkout/CardTenderSection.js';
import { SplitTenderSection } from './checkout/SplitTenderSection.js';
import { CheckoutSuccess } from './checkout/CheckoutSuccess.js';

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: CartItem[];
  customer: Customer | null;
  saleDiscount?: number;
  activeSession?: RegisterSession | null;
  onOpenSessionModal?: () => void;
  onCompleteSale: (tender: {
    cash_paid: number;
    cash_tendered: number;
    wallet_paid: number;
    credit_amount: number;
    check_paid?: number;
    card_paid?: number;
    traite_paid?: number;
    transfer_paid?: number;
    check_number?: string;
    check_bank?: string;
    check_due_date?: string;
    traite_number?: string;
    traite_bank?: string;
    traite_due_date?: string;
    transfer_reference?: string;
    transfer_bank?: string;
    card_reference?: string;
    total_discount?: number;
  }) => Promise<{
    sale_id: string;
    receipt_number: string;
    negative_stock_items?: NegativeStockItem[];
  } | null>;
  onPrintReceipt: (saleId: string) => void;
  onPrintInvoice: (saleId: string) => void;
  onPrintDeliveryNote?: (saleId: string) => void;
  onSaleDone?: () => void;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  isOpen,
  onClose,
  onSaleDone,
  items,
  customer,
  saleDiscount = 0,
  activeSession,
  onOpenSessionModal,
  onCompleteSale,
  onPrintReceipt,
  onPrintInvoice,
  onPrintDeliveryNote
}) => {
  useModalScanPause(isOpen);

  const totals = calculateCartTotals(items, saleDiscount);
  const totalTTC = totals.totalTTC;
  const enabledPaymentMethods = getEnabledPaymentMethods();
  const enabledPaymentMethodKey = enabledPaymentMethods.join('|');
  const splitEnabled = enabledPaymentMethods.length > 1;
  const hasPaymentMethod = (method: PaymentMethod) => enabledPaymentMethods.includes(method);

  const [paymentMode, setPaymentMode] = useState<'CASH' | 'CHECK' | 'TRAITE' | 'TRANSFER' | 'CARD' | 'SPLIT'>('CASH');
  const [cashPaid, setCashPaid] = useState<string>('');
  const [walletPaid, setWalletPaid] = useState<string>('');
  const [creditAmount, setCreditAmount] = useState<string>('');
  const [checkPaid, setCheckPaid] = useState<string>('0.000');
  const [checkNumber, setCheckNumber] = useState<string>('');
  const [checkBank, setCheckBank] = useState<string>('BIAT');
  const [checkDueDate, setCheckDueDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [traitePaid, setTraitePaid] = useState<string>('0.000');
  const [traiteNumber, setTraiteNumber] = useState<string>('');
  const [traiteBank, setTraiteBank] = useState<string>('BIAT');
  const [traiteDueDate, setTraiteDueDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().split('T')[0];
  });
  const [transferPaid, setTransferPaid] = useState<string>('0.000');
  const [transferReference, setTransferReference] = useState<string>('');
  const [transferBank, setTransferBank] = useState<string>('BIAT');
  const [cardPaid, setCardPaid] = useState<string>('0.000');
  const [cardReference, setCardReference] = useState<string>('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [changeDue, setChangeDue] = useState<number>(0);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const isSubmittingRef = useRef<boolean>(false);
  const cashInputRef = useRef<HTMLInputElement>(null);
  const startNextSaleBtnRef = useRef<HTMLButtonElement>(null);
  const [completedSale, setCompletedSale] = useState<{
    sale_id: string;
    receipt_number: string;
    negative_stock_items?: NegativeStockItem[];
  } | null>(null);
  const [autoAdvanceSeconds, setAutoAdvanceSeconds] = useState<number | null>(null);
  const [isPrintingDirect, setIsPrintingDirect] = useState(false);
  const [printSuccessMessage, setPrintSuccessMessage] = useState<string | null>(null);
  const [highChangeConfirmed, setHighChangeConfirmed] = useState<boolean>(false);
  const [scannerError, setScannerError] = useState<string | null>(null);

  // Modals for post-sale check/traite print
  const [isCheckPrintOpen, setIsCheckPrintOpen] = useState(false);
  const [isTraitePrintOpen, setIsTraitePrintOpen] = useState(false);
  const [printedPaperData, setPrintedPaperData] = useState<CommercialPaper | null>(null);

  const handleDone = () => {
    setAutoAdvanceSeconds(null);
    onSaleDone?.();
    onClose();
  };

  // Initialize tender when modal opens & auto-focus
  useEffect(() => {
    if (isOpen) {
      setPaymentMode('CASH');
      setCashPaid(totalTTC.toFixed(3));
      setWalletPaid('0.000');
      setCreditAmount('0.000');
      setCheckPaid('0.000');
      setCheckNumber('');
      setCheckBank('BIAT');
      setCheckDueDate(new Date().toISOString().split('T')[0]);
      setTraitePaid('0.000');
      setTraiteNumber('');
      setTraiteBank('BIAT');
      const nextMonth = new Date();
      nextMonth.setDate(nextMonth.getDate() + 30);
      setTraiteDueDate(nextMonth.toISOString().split('T')[0]);
      setTransferPaid('0.000');
      setTransferReference('');
      setTransferBank('BIAT');
      setCardPaid('0.000');
      setCardReference('');
      setValidationError(null);
      setScannerError(null);
      setChangeDue(0);
      setIsSubmitting(false);
      isSubmittingRef.current = false;
      setCompletedSale(null);
      setAutoAdvanceSeconds(null);
      setHighChangeConfirmed(false);
      setIsCheckPrintOpen(false);
      setIsTraitePrintOpen(false);
      setPrintedPaperData(null);
      setTimeout(() => {
        cashInputRef.current?.focus();
        cashInputRef.current?.select();
      }, 50);
    }
  }, [isOpen, totalTTC]);

  // A tender can be switched off in Settings while this modal is mounted.
  useEffect(() => {
    if (!isOpen) return;
    if (paymentMode !== 'CASH' && paymentMode !== 'SPLIT' && !hasPaymentMethod(paymentMode)) {
      setPaymentMode('CASH');
    }
    if (paymentMode === 'SPLIT' && !splitEnabled) {
      setPaymentMode('CASH');
    }
    if (!hasPaymentMethod('WALLET')) setWalletPaid('0.000');
    if (!hasPaymentMethod('CREDIT')) setCreditAmount('0.000');
  }, [isOpen, paymentMode, enabledPaymentMethodKey, splitEnabled]);

  // Focus next sale button once completed
  useEffect(() => {
    if (completedSale) {
      setTimeout(() => {
        startNextSaleBtnRef.current?.focus();
      }, 80);
    }
  }, [completedSale]);

  // Auto-refresh countdown after completed sale (3 seconds)
  useEffect(() => {
    if (!completedSale || autoAdvanceSeconds === null) return;

    if (autoAdvanceSeconds <= 0) {
      handleDone();
      return;
    }

    const timer = setTimeout(() => {
      setAutoAdvanceSeconds(prev => (prev !== null && prev > 1 ? prev - 1 : 0));
    }, 1000);

    return () => clearTimeout(timer);
  }, [completedSale, autoAdvanceSeconds]);

  // Handle hardware / gesture back button
  useEffect(() => {
    if (!isOpen) return;
    return registerBackHandler(() => {
      if (isCheckPrintOpen) {
        setIsCheckPrintOpen(false);
        return true;
      }
      if (isTraitePrintOpen) {
        setIsTraitePrintOpen(false);
        return true;
      }
      if (completedSale) {
        handleDone();
      } else {
        onClose();
      }
      return true;
    });
  }, [isOpen, completedSale, isCheckPrintOpen, isTraitePrintOpen, onSaleDone, onClose]);

  // Recalculate validation & change due
  useEffect(() => {
    if (!isOpen || completedSale) return;

    if (scannerError) {
      setValidationError(scannerError);
      setChangeDue(0);
      return;
    }

    const cash = parseFloat(cashPaid) || 0;
    const wallet = parseFloat(walletPaid) || 0;
    const credit = parseFloat(creditAmount) || 0;
    const check = parseFloat(checkPaid) || 0;
    const card = parseFloat(cardPaid) || 0;
    const traite = parseFloat(traitePaid) || 0;
    const transfer = parseFloat(transferPaid) || 0;

    const res = validateSplitPayment(totalTTC, cash, wallet, credit, customer, {
      rawCashString: cashPaid,
      highChangeConfirmed,
      checkPaid: check,
      cardPaid: card,
      traitePaid: traite,
      transferPaid: transfer
    });
    if (!res.valid) {
      setValidationError(res.error || 'Invalid payment amounts');
      setChangeDue(res.changeDue || 0);
    } else {
      setValidationError(null);
      setChangeDue(res.changeDue);
    }
  }, [cashPaid, walletPaid, creditAmount, checkPaid, cardPaid, traitePaid, transferPaid, totalTTC, customer, isOpen, completedSale, highChangeConfirmed, scannerError]);

  // Dynamic banknote options for quick cash tender
  const nonCashPaidSoFar = (parseFloat(walletPaid) || 0) + (parseFloat(creditAmount) || 0) + (parseFloat(checkPaid) || 0) + (parseFloat(cardPaid) || 0) + (parseFloat(traitePaid) || 0) + (parseFloat(transferPaid) || 0);
  const cashRemaining = Math.max(0, roundMoney(totalTTC - nonCashPaidSoFar));

  const quickCashOptions = useMemo(() => {
    if (cashRemaining <= 0) return [];
    const candidates = new Set<number>();
    const nextFive = Math.ceil(cashRemaining / 5) * 5;
    const nextTen = Math.ceil(cashRemaining / 10) * 10;
    const nextTwenty = Math.ceil(cashRemaining / 20) * 20;
    const nextFifty = Math.ceil(cashRemaining / 50) * 50;

    if (nextFive > cashRemaining) candidates.add(nextFive);
    if (nextTen > cashRemaining) candidates.add(nextTen);
    if (nextTwenty > cashRemaining) candidates.add(nextTwenty);
    if (nextFifty > cashRemaining) candidates.add(nextFifty);

    [10, 20, 50, 100].forEach(d => {
      if (d > cashRemaining) candidates.add(d);
    });

    return Array.from(candidates).sort((a, b) => a - b).slice(0, 3);
  }, [cashRemaining]);

  // Fast-checkout keyboard listener (Enter to complete / start next)
  useEffect(() => {
    if (!isOpen) return;
    const handleModalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        if (completedSale) {
          e.preventDefault();
          handleDone();
        } else {
          const intPart = cashPaid.split('.')[0].replace(/^[-+]/, '').replace(/^0+/, '') || '0';
          if (intPart.length > 7) {
            e.preventDefault();
            setCashPaid('');
            setScannerError('Montant espèces invalide - code-barres scanné ?');
            setValidationError('Montant espèces invalide - code-barres scanné ?');
            return;
          }

          const cash = parseFloat(cashPaid) || 0;
          if (cash > Math.max(100 * totalTTC, 1000)) {
            e.preventDefault();
            setValidationError('Montant espèces invalide - code-barres scanné ?');
            return;
          }

          if (!validationError && !isSubmittingRef.current && (!activeSession || activeSession.status === 'OPEN')) {
            e.preventDefault();
            handleSubmit();
          }
        }
      } else if (e.key === 'Escape' && !isSubmittingRef.current) {
        e.preventDefault();
        if (completedSale) {
          handleDone();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleModalKeyDown);
    return () => window.removeEventListener('keydown', handleModalKeyDown);
  }, [isOpen, completedSale, validationError, activeSession, cashPaid, walletPaid, creditAmount, checkPaid, cardPaid, totalTTC, highChangeConfirmed]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen);

  if (!isOpen) return null;

  const handleSelectPaymentMode = (mode: 'CASH' | 'CHECK' | 'TRAITE' | 'TRANSFER' | 'CARD' | 'SPLIT') => {
    if (mode === 'SPLIT') {
      if (!splitEnabled) return;
    } else if (!hasPaymentMethod(mode)) {
      return;
    }
    setPaymentMode(mode);
    setValidationError(null);
    if (mode === 'CASH') {
      setCashPaid(totalTTC.toFixed(3));
      setCheckPaid('0.000');
      setTraitePaid('0.000');
      setTransferPaid('0.000');
      setCardPaid('0.000');
      setWalletPaid('0.000');
      setCreditAmount('0.000');
    } else if (mode === 'CHECK') {
      setCheckPaid(totalTTC.toFixed(3));
      setCashPaid('0.000');
      setTraitePaid('0.000');
      setTransferPaid('0.000');
      setCardPaid('0.000');
      setWalletPaid('0.000');
      setCreditAmount('0.000');
    } else if (mode === 'TRAITE') {
      setTraitePaid(totalTTC.toFixed(3));
      setCashPaid('0.000');
      setCheckPaid('0.000');
      setTransferPaid('0.000');
      setCardPaid('0.000');
      setWalletPaid('0.000');
      setCreditAmount('0.000');
    } else if (mode === 'TRANSFER') {
      setTransferPaid(totalTTC.toFixed(3));
      setCashPaid('0.000');
      setCheckPaid('0.000');
      setTraitePaid('0.000');
      setCardPaid('0.000');
      setWalletPaid('0.000');
      setCreditAmount('0.000');
    } else if (mode === 'CARD') {
      setCardPaid(totalTTC.toFixed(3));
      setCashPaid('0.000');
      setCheckPaid('0.000');
      setTraitePaid('0.000');
      setTransferPaid('0.000');
      setWalletPaid('0.000');
      setCreditAmount('0.000');
    }
  };

  const handleQuickCash = (amount: number) => {
    setCashPaid(amount.toFixed(3));
    setCreditAmount('0.000');
    setHighChangeConfirmed(false);
  };

  const handleApplyMaxWallet = () => {
    if (!customer || customer.wallet_balance <= 0) return;
    const maxUsable = Math.min(totalTTC, roundMoney(customer.wallet_balance));
    setWalletPaid(maxUsable.toFixed(3));
    const remainder = roundMoney(totalTTC - maxUsable);
    
    const currentCredit = parseFloat(creditAmount) || 0;
    if (currentCredit > 0) {
      setCreditAmount(remainder.toFixed(3));
      setCashPaid('0.000');
    } else {
      setCashPaid(remainder.toFixed(3));
      setCreditAmount('0.000');
    }
    setHighChangeConfirmed(false);
  };

  const handleApplyCredit = () => {
    if (!customer) return;
    const otherNonCash = (parseFloat(walletPaid) || 0) + (parseFloat(checkPaid) || 0) + (parseFloat(traitePaid) || 0) + (parseFloat(transferPaid) || 0) + (parseFloat(cardPaid) || 0);
    const remaining = Math.max(0, roundMoney(totalTTC - otherNonCash));
    setCreditAmount(remaining.toFixed(3));
    setCashPaid('0.000');
    setHighChangeConfirmed(false);
  };

  const handleSubmit = async () => {
    if (isSubmittingRef.current) return;
    const intPart = cashPaid.split('.')[0].replace(/^[-+]/, '').replace(/^0+/, '') || '0';
    if (intPart.length > 7) {
      setCashPaid('');
      setScannerError('Montant espèces invalide - code-barres scanné ?');
      setValidationError('Montant espèces invalide - code-barres scanné ?');
      return;
    }

    const cash = parseFloat(cashPaid) || 0;
    if (cash > Math.max(100 * totalTTC, 1000)) {
      setValidationError('Montant espèces invalide - code-barres scanné ?');
      return;
    }

    const wallet = parseFloat(walletPaid) || 0;
    const credit = parseFloat(creditAmount) || 0;
    const check = parseFloat(checkPaid) || 0;
    const card = parseFloat(cardPaid) || 0;
    const traite = parseFloat(traitePaid) || 0;
    const transfer = parseFloat(transferPaid) || 0;

    const disabledTender = ([
      ['WALLET', wallet],
      ['CREDIT', credit],
      ['CHECK', check],
      ['CARD', card],
      ['TRAITE', traite],
      ['TRANSFER', transfer]
    ] as const).find(([method, amount]) => amount > 0 && !hasPaymentMethod(method));
    if (disabledTender) {
      setValidationError(`Moyen de paiement désactivé : ${disabledTender[0]}.`);
      return;
    }

    const res = validateSplitPayment(totalTTC, cash, wallet, credit, customer, {
      rawCashString: cashPaid,
      highChangeConfirmed,
      checkPaid: check,
      cardPaid: card,
      traitePaid: traite,
      transferPaid: transfer
    });
    if (!res.valid) {
      setValidationError(res.error || 'Validation failed');
      return;
    }

    if (activeSession !== undefined && (!activeSession || activeSession.status !== 'OPEN')) {
      setValidationError('La caisse est fermée. Une session de caisse ouverte est obligatoire pour finaliser la vente.');
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const payload = buildPaymentPayload(totalTTC, cash, wallet, credit, check, card, traite, transfer);
      const result = await onCompleteSale({
        ...payload,
        check_number: check > 0 ? checkNumber.trim() || undefined : undefined,
        check_bank: check > 0 ? checkBank.trim() || undefined : undefined,
        check_due_date: check > 0 ? checkDueDate || undefined : undefined,
        traite_number: traite > 0 ? traiteNumber.trim() || undefined : undefined,
        traite_bank: traite > 0 ? traiteBank.trim() || undefined : undefined,
        traite_due_date: traite > 0 ? traiteDueDate || undefined : undefined,
        transfer_reference: transfer > 0 ? transferReference.trim() || undefined : undefined,
        transfer_bank: transfer > 0 ? transferBank.trim() || undefined : undefined,
        card_reference: card > 0 ? cardReference.trim() || undefined : undefined,
        total_discount: saleDiscount || 0
      });
      if (result) {
        setCompletedSale(result);
        setAutoAdvanceSeconds(10);
      }
    } catch (err: any) {
      setValidationError(err.message || 'Error processing checkout');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handlePrint58mm = async () => {
    setAutoAdvanceSeconds(null);
    if (!completedSale) return;
    setIsPrintingDirect(true);
    setPrintSuccessMessage(null);

    try {
      const targetId = completedSale.sale_id || completedSale.receipt_number;
      const tender = buildPaymentPayload(totals.totalTTC, parseFloat(cashPaid) || 0, parseFloat(walletPaid) || 0, parseFloat(creditAmount) || 0);
      const salePayload: any = {
        id: targetId,
        receipt_number: completedSale.receipt_number,
        date: new Date().toISOString(),
        customer_name: customer?.name || 'Client Passager',
        subtotal_ht: totals.subtotalHT,
        tva_rate: totals.tvaRate,
        tva_amount: totals.tvaAmount,
        tax_breakdown: totals.taxBreakdown,
        total_ttc: totals.totalTTC,
        total_discount: saleDiscount || 0,
        cash_paid: tender.cash_paid,
        cash_tendered: tender.cash_tendered,
        wallet_paid: parseFloat(walletPaid) || 0,
        credit_amount: parseFloat(creditAmount) || 0,
        change_given: changeDue || 0,
        items: items.map(item => ({
          catalog_product_name: item.name,
          name: item.name,
          description: item.name,
          quantity: item.quantity,
          unit_price: item.unit_price,
          pack_multiplier: item.pack_multiplier || 1,
          discount_amount: item.discount_amount || 0,
          line_total: Math.max(0, (item.unit_price * item.quantity) - (item.discount_amount || 0))
        }))
      };

      // 1. Direct WebUSB
      if (webUsbPrinter.getStatus().isConnected) {
        await webUsbPrinter.printReceipt(salePayload);
        setPrintSuccessMessage('Ticket imprimé via WebUSB !');
        setTimeout(() => setPrintSuccessMessage(null), 3500);
        return;
      }

      // 2. Direct Bluetooth Classic (SPP) on Android (MPT-II)
      if (nativeSppPrinter.isSupported()) {
        try {
          await nativeSppPrinter.printReceipt(salePayload);
          setPrintSuccessMessage('Ticket imprimé via Bluetooth SPP !');
          setTimeout(() => setPrintSuccessMessage(null), 3500);
          return;
        } catch (sppErr: any) {
          console.warn('[SPP] Bluetooth print attempt failed:', sppErr);
          setPrintSuccessMessage(`Ticket enregistré (impression: ${sppErr?.message || 'non disponible'})`);
          setTimeout(() => setPrintSuccessMessage(null), 4000);
          return;
        }
      }

      // 3. Direct WebBluetooth on mobile
      if (webBluetoothPrinter.getStatus().isConnected) {
        await webBluetoothPrinter.printReceipt(salePayload);
        setPrintSuccessMessage('Ticket imprimé via Bluetooth !');
        setTimeout(() => setPrintSuccessMessage(null), 3500);
        return;
      }

      // 4. Attempt backend POS hardware print
      const res = await fetch('/api/hardware/printer/print', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sale_id: targetId, sale: salePayload })
      });
      if (res.ok) {
        setPrintSuccessMessage('Ticket imprimé avec succès !');
        setTimeout(() => setPrintSuccessMessage(null), 3500);
        return;
      }
    } catch (err) {
      console.warn('Direct printer call failed:', err);
    } finally {
      setIsPrintingDirect(false);
    }

    onPrintReceipt(completedSale.sale_id || completedSale.receipt_number);
  };

  const handleOpenCheckPrint = () => {
    setAutoAdvanceSeconds(null);
    const paper: CommercialPaper = {
      id: completedSale?.sale_id || 'new',
      paper_number: checkNumber.trim() || 'CHQ-001',
      type: 'CHEQUE',
      direction: 'RECEIVED',
      bank_name: checkBank || 'BIAT',
      amount: parseFloat(checkPaid) || 0,
      amount_words: '',
      drawer_name: customer?.name || 'Client Passager',
      payee_name: getShopInfo().shop_name || DEFAULT_SHOP_NAME,
      issue_date: new Date().toISOString().split('T')[0],
      due_date: checkDueDate,
      status: 'EN_PORTEFEUILLE',
      sale_id: completedSale?.sale_id,
      customer_id: customer?.id,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    setPrintedPaperData(paper);
    setIsCheckPrintOpen(true);
  };

  const handleOpenTraitePrint = () => {
    setAutoAdvanceSeconds(null);
    const paper: CommercialPaper = {
      id: completedSale?.sale_id || 'new',
      paper_number: traiteNumber.trim() || 'TR-001',
      type: 'TRAITE',
      direction: 'RECEIVED',
      bank_name: traiteBank || 'BIAT',
      amount: parseFloat(traitePaid) || 0,
      amount_words: '',
      drawer_name: customer?.name || 'Client',
      payee_name: getShopInfo().shop_name || DEFAULT_SHOP_NAME,
      issue_date: new Date().toISOString().split('T')[0],
      due_date: traiteDueDate,
      status: 'EN_PORTEFEUILLE',
      sale_id: completedSale?.sale_id,
      customer_id: customer?.id,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    setPrintedPaperData(paper);
    setIsTraitePrintOpen(true);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-modal-title"
        tabIndex={-1}
        className="bg-surface-container rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden flex flex-col border border-surface-container-highest/60 my-auto max-h-[95dvh] text-on-surface outline-none"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-surface-container-low px-4 py-3 sm:px-5 sm:py-3.5 flex items-center justify-between shrink-0 border-b border-surface-container-highest/60">
          <div>
            <h2 id="checkout-modal-title" className="text-sm sm:text-base font-headline font-bold text-on-surface">
              {completedSale ? 'Vente Finalisée' : 'Encaisser la Vente'}
            </h2>
            <p className="text-pos-caption text-on-surface-variant">
              {customer ? `${customer.name} (${customer.type})` : 'Client Passager (Comptoir)'}
            </p>
          </div>
          {!completedSale && (
            <div className="flex items-center gap-3">
              <div className="text-right">
                <span className="text-pos-badge text-on-surface-variant uppercase tracking-wider block font-semibold leading-none">TOTAL À PAYER</span>
                <span className="text-3xl font-headline font-black text-primary font-mono leading-tight">{formatMoney(totalTTC)}</span>
              </div>
              <button
                onClick={onClose}
                aria-label="Fermer"
                className="text-on-surface-variant hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-surface-container-high transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          )}
          {completedSale && (
            <button
              onClick={handleDone}
              aria-label="Fermer"
              className="text-on-surface-variant hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-surface-container-high transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Content */}
        <div className="p-4 sm:p-5 flex-1 overflow-y-auto space-y-4">
          {completedSale ? (
            <CheckoutSuccess
              completedSale={completedSale}
              changeDue={changeDue}
              printSuccessMessage={printSuccessMessage}
              isPrintingDirect={isPrintingDirect}
              checkPaid={checkPaid}
              traitePaid={traitePaid}
              autoAdvanceSeconds={autoAdvanceSeconds}
              startNextSaleBtnRef={startNextSaleBtnRef}
              onPrint58mm={handlePrint58mm}
              onPrintInvoice={onPrintInvoice}
              onPrintDeliveryNote={onPrintDeliveryNote}
              onPrintReceipt={onPrintReceipt}
              onOpenCheckPrint={handleOpenCheckPrint}
              onOpenTraitePrint={handleOpenTraitePrint}
              onDone={handleDone}
              onCancelAutoAdvance={() => setAutoAdvanceSeconds(null)}
            />
          ) : (
            <>
              {/* Total Due Banner */}
              <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3.5 sm:p-4 flex items-center justify-between">
                <div>
                  <span className="text-pos-badge font-bold text-on-surface-variant uppercase tracking-wider block">
                    Total Net à Payer
                  </span>
                  <div className="text-3xl sm:text-4xl font-headline font-black text-primary tracking-tight font-mono">
                    {formatMoney(totalTTC)}
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-pos-badge font-semibold text-on-surface-variant block uppercase tracking-wider">Articles au panier</span>
                  <span className="text-xs font-mono font-bold text-on-surface">{totals.itemCount} réf. ({totals.totalPieces} pcs)</span>
                </div>
              </div>

              {/* Closed Register Notice */}
              {activeSession !== undefined && (!activeSession || activeSession.status !== 'OPEN') && (
                <div className="bg-tertiary/10 border border-tertiary/20 text-on-surface rounded-xl px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-tertiary shrink-0" />
                    <span className="text-tertiary">Caisse fermée — Session obligatoire pour finaliser la vente.</span>
                  </div>
                  {onOpenSessionModal && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSessionModal();
                      }}
                      className="bg-tertiary hover:bg-tertiary/90 text-on-tertiary font-bold px-2.5 py-1 rounded-lg text-xs shrink-0 transition-colors shadow-xs"
                    >
                      Ouvrir la caisse
                    </button>
                  )}
                </div>
              )}

              {/* Discount Summary if applied */}
              {totals.totalDiscount > 0 && (
                <div className="bg-tertiary/10 border border-tertiary/20 text-on-surface rounded-xl px-3 py-2 flex items-center justify-between text-xs font-bold">
                  <span className="flex items-center gap-1.5 text-tertiary">
                    <Tag className="w-3.5 h-3.5" />
                    Remises déduites :
                  </span>
                  <span className="font-mono text-tertiary">-{formatMoney(totals.totalDiscount)}</span>
                </div>
              )}

              {/* Loaned Containers Notice */}
              {(() => {
                const totalLoaned = items.filter(i => i.loan_container).reduce((sum, i) => sum + calculateContainersNeeded(i.quantity, i.pack_multiplier, i.size_label, i.container_capacity_liters, i.name), 0);
                if (totalLoaned <= 0) return null;
                return (
                  <div className="bg-primary/10 border border-primary/20 text-on-surface rounded-xl px-3 py-2 flex items-center gap-2 text-xs">
                    <Package className="w-4 h-4 text-primary shrink-0" />
                    <span>
                      <strong className="text-primary">Consignes prêtées ({totalLoaned} pcs)</strong> enregistrées pour <strong>{customer ? customer.name : 'Passager'}</strong>.
                    </span>
                  </div>
                );
              })()}

              {/* Payment Mode Selector Tabs */}
              <TenderModeTabs
                paymentMode={paymentMode}
                onSelect={handleSelectPaymentMode}
                checkEnabled={hasPaymentMethod('CHECK')}
                traiteEnabled={hasPaymentMethod('TRAITE')}
                transferEnabled={hasPaymentMethod('TRANSFER')}
                cardEnabled={hasPaymentMethod('CARD')}
                splitEnabled={splitEnabled}
              />

              {/* Cash Section: visible when CASH or SPLIT */}
              {(paymentMode === 'CASH' || paymentMode === 'SPLIT') && (
                <CashTenderSection
                  paymentMode={paymentMode}
                  totalTTC={totalTTC}
                  cashRemaining={cashRemaining}
                  nonCashPaidSoFar={nonCashPaidSoFar}
                  quickCashOptions={quickCashOptions}
                  cashPaid={cashPaid}
                  walletPaid={walletPaid}
                  creditAmount={creditAmount}
                  checkPaid={checkPaid}
                  traitePaid={traitePaid}
                  transferPaid={transferPaid}
                  cardPaid={cardPaid}
                  customer={customer}
                  cashInputRef={cashInputRef}
                  onCashChange={setCashPaid}
                  onQuickCash={handleQuickCash}
                  onSetExactCash={setCashPaid}
                  onSetCreditAmount={setCreditAmount}
                  onSetHighChangeConfirmed={setHighChangeConfirmed}
                  onClearScannerError={() => setScannerError(null)}
                  scannerError={scannerError}
                />
              )}

              {/* Check Section: visible when CHECK or SPLIT */}
              {(paymentMode === 'CHECK' || paymentMode === 'SPLIT') && (
                <CheckTenderSection
                  isSplit={paymentMode === 'SPLIT'}
                  totalTTC={totalTTC}
                  checkPaid={checkPaid}
                  checkNumber={checkNumber}
                  checkBank={checkBank}
                  checkDueDate={checkDueDate}
                  cashPaid={cashPaid}
                  traitePaid={traitePaid}
                  transferPaid={transferPaid}
                  cardPaid={cardPaid}
                  walletPaid={walletPaid}
                  creditAmount={creditAmount}
                  onCheckPaidChange={setCheckPaid}
                  onCheckNumberChange={setCheckNumber}
                  onCheckBankChange={setCheckBank}
                  onCheckDueDateChange={setCheckDueDate}
                />
              )}

              {/* Traite Section: visible when TRAITE or SPLIT */}
              {(paymentMode === 'TRAITE' || paymentMode === 'SPLIT') && (
                <TraiteTenderSection
                  isSplit={paymentMode === 'SPLIT'}
                  totalTTC={totalTTC}
                  customer={customer}
                  traitePaid={traitePaid}
                  traiteNumber={traiteNumber}
                  traiteBank={traiteBank}
                  traiteDueDate={traiteDueDate}
                  cashPaid={cashPaid}
                  checkPaid={checkPaid}
                  cardPaid={cardPaid}
                  transferPaid={transferPaid}
                  walletPaid={walletPaid}
                  creditAmount={creditAmount}
                  onTraitePaidChange={setTraitePaid}
                  onTraiteNumberChange={setTraiteNumber}
                  onTraiteBankChange={setTraiteBank}
                  onTraiteDueDateChange={setTraiteDueDate}
                />
              )}

              {/* Transfer Section: visible when TRANSFER or SPLIT */}
              {(paymentMode === 'TRANSFER' || paymentMode === 'SPLIT') && (
                <TransferTenderSection
                  isSplit={paymentMode === 'SPLIT'}
                  totalTTC={totalTTC}
                  transferPaid={transferPaid}
                  transferReference={transferReference}
                  transferBank={transferBank}
                  cashPaid={cashPaid}
                  checkPaid={checkPaid}
                  cardPaid={cardPaid}
                  traitePaid={traitePaid}
                  walletPaid={walletPaid}
                  creditAmount={creditAmount}
                  onTransferPaidChange={setTransferPaid}
                  onTransferReferenceChange={setTransferReference}
                  onTransferBankChange={setTransferBank}
                />
              )}

              {/* Card Section: visible when CARD or SPLIT */}
              {(paymentMode === 'CARD' || paymentMode === 'SPLIT') && (
                <CardTenderSection
                  isSplit={paymentMode === 'SPLIT'}
                  totalTTC={totalTTC}
                  cardPaid={cardPaid}
                  cardReference={cardReference}
                  cashPaid={cashPaid}
                  checkPaid={checkPaid}
                  traitePaid={traitePaid}
                  transferPaid={transferPaid}
                  walletPaid={walletPaid}
                  creditAmount={creditAmount}
                  onCardPaidChange={setCardPaid}
                  onCardReferenceChange={setCardReference}
                />
              )}

              {/* Split Tender Inputs (Wallet and Credit) */}
              <SplitTenderSection
                customer={customer}
                walletEnabled={hasPaymentMethod('WALLET')}
                creditEnabled={hasPaymentMethod('CREDIT')}
                totalTTC={totalTTC}
                walletPaid={walletPaid}
                creditAmount={creditAmount}
                onWalletPaidChange={setWalletPaid}
                onCreditAmountChange={setCreditAmount}
                onApplyMaxWallet={handleApplyMaxWallet}
                onApplyCredit={handleApplyCredit}
              />

              {/* Change Due Display */}
              <div className="flex items-center justify-between bg-primary/10 border border-primary/20 rounded-xl px-4 py-3">
                <span className="text-xs font-bold text-primary uppercase tracking-wider">
                  Monnaie à rendre :
                </span>
                <span className="text-2xl font-headline font-black text-primary font-mono">
                  {formatMoney(changeDue)}
                </span>
              </div>

              {/* High Change Due Confirmation */}
              {changeDue > 500 && (
                <div className="bg-tertiary/10 border border-tertiary/20 rounded-xl p-3 text-on-surface text-xs flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-5 h-5 text-tertiary shrink-0" />
                    <span>
                      <strong className="text-tertiary">Rendu de monnaie élevé ({formatMoney(changeDue)} &gt; 500 DT)</strong> : veuillez confirmer ce montant.
                    </span>
                  </div>
                  <label className="flex items-center gap-1.5 font-bold cursor-pointer bg-surface-container-high px-2.5 py-1.5 rounded-lg border border-surface-container-highest shrink-0 select-none hover:bg-surface-bright">
                    <input
                      type="checkbox"
                      checked={highChangeConfirmed}
                      onChange={e => setHighChangeConfirmed(e.target.checked)}
                      className="w-4 h-4 text-tertiary rounded"
                    />
                    <span>Confirmer</span>
                  </label>
                </div>
              )}

              {/* Validation Error */}
              {validationError && (
                <div className="flex items-center gap-2 text-rose-400 bg-rose-500/10 border border-rose-500/20 px-3 py-2 rounded-xl text-xs font-semibold">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{validationError}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer for Active Checkout */}
        {!completedSale && (
          <div className="sticky bottom-0 z-10 bg-surface-container-low border-t border-surface-container-highest/60 p-4 flex gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold rounded-xl transition-colors border border-surface-container-highest/60 text-xs sm:text-sm"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={Boolean(validationError) || isSubmitting || (activeSession !== undefined && (!activeSession || activeSession.status !== 'OPEN'))}
              onClick={handleSubmit}
              className="flex-[2] py-3.5 min-h-[50px] bg-primary hover:bg-primary/90 disabled:opacity-40 disabled:hover:bg-primary text-on-primary font-headline font-extrabold rounded-xl shadow-[0_0_24px_rgba(78,222,163,0.35)] transition-all text-sm sm:text-base flex items-center justify-center gap-2 active:scale-[0.99]"
            >
              {isSubmitting
                ? 'Traitement...'
                : activeSession !== undefined && (!activeSession || activeSession.status !== 'OPEN')
                ? 'Caisse fermée'
                : 'Valider et ouvrir le tiroir'}
            </button>
          </div>
        )}
      </div>

      {isCheckPrintOpen && (
        <CheckPrintModal
          isOpen={isCheckPrintOpen}
          onClose={() => setIsCheckPrintOpen(false)}
          paper={printedPaperData}
        />
      )}
      {isTraitePrintOpen && (
        <TraitePrintModal
          isOpen={isTraitePrintOpen}
          onClose={() => setIsTraitePrintOpen(false)}
          paper={printedPaperData}
        />
      )}
    </div>
  );
};
