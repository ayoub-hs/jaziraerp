import React, { useState, useEffect } from 'react';
import {
  FileText,
  Download,
  Mail,
  Plus,
  Search,
  CheckCircle,
  AlertCircle,
  Calendar,
  Printer,
  X,
  Building2,
  DollarSign,
  Pencil,
  Ban
} from 'lucide-react';
import type { WithholdingCertificate, Customer, Supplier, TejDeclaration } from '../../types/index.js';
import { formatMoney, formatDate } from '../../utils/formatters.js';
import { DateInput } from '../shared/DateInput.js';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import { TEJ_OPERATION_CODES, expectedTejOperationRate } from '../../../shared/tejOperations.js';
import { parseTunisianMf } from '../../../shared/tunisianMf.js';
import { getShopInfo } from '../../services/shopInfo.js';
import { DEFAULT_SHOP_NAME } from '../../../shared/branding.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface WithholdingViewProps {
  customers: Customer[];
  suppliers?: Supplier[];
  onRefreshData?: () => void;
  /** Historical/legal consultation when the TEJ module is disabled. */
  readOnly?: boolean;
}

const TEJ_DECLARATION_STATUS_LABELS: Record<string, string> = {
  GENERATED: 'Générée',
  FILED: 'Déposée',
  ACCEPTED: 'Acceptée',
  REJECTED: 'Rejetée',
  SUPERSEDED: 'Remplacée'
};

function declarationStatusClass(status: string): string {
  switch (status) {
    case 'ACCEPTED':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'FILED':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'REJECTED':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    case 'SUPERSEDED':
      return 'bg-surface-container-highest text-on-surface-variant border-surface-container-highest';
    default:
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  }
}

interface TejTaxLine {
  code: string;
  taux: string;
  amount: string;
}

interface TejEditForm {
  tej_operation_code: string;
  beneficiary_id_type: 'MF' | 'CIN' | 'PASSPORT' | 'RESIDENCE' | 'OTHER';
  beneficiary_category: 'PP' | 'PM' | '';
  beneficiary_resident: boolean;
  beneficiary_birth_date: string;
  beneficiary_country: string;
  beneficiary_activity: string;
  beneficiary_phone: string;
  fiscal_year: string;
  cnpc: boolean;
  p_charge: boolean;
  ht_amount: string;
  vat_rate: string;
  vat_amount: string;
  ttc_amount: string;
  notes: string;
  taxes: TejTaxLine[];
}

const TEJ_ACTION_LABELS: Record<string, string> = {
  ADD: 'Ajout en attente',
  MODIFY: 'Modification en attente',
  CANCEL: 'Annulation en attente'
};

function parseCertificateTaxes(raw: string | null | undefined): TejTaxLine[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item: any) => ({
      code: String(item?.code || ''),
      taux: item?.taux === undefined || item?.taux === null ? '' : String(item.taux),
      amount: item?.amount === undefined || item?.amount === null ? '' : String(item.amount)
    }));
  } catch {
    return [];
  }
}

export const WithholdingView: React.FC<WithholdingViewProps> = ({
  customers,
  suppliers = [],
  onRefreshData,
  readOnly = false
}) => {
  const [certificates, setCertificates] = useState<WithholdingCertificate[]>([]);
  const [declarations, setDeclarations] = useState<TejDeclaration[]>([]);
  const { keyFor, clear: clearRequestKey } = useRequestKey();
  const [loading, setLoading] = useState(false);
  const [declarationLoading, setDeclarationLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedDirection, setSelectedDirection] = useState<'ALL' | 'CLIENT' | 'FOURNISSEUR'>('ALL');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  useDialogA11y<HTMLDivElement>(isCreateModalOpen, () => setIsCreateModalOpen(false), '[data-dialog="withholding-create"]');
  const [exportMonth, setExportMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [actionFeedback, setActionFeedback] = useState<{ message: string; isError?: boolean } | null>(null);

  // Print view state
  const [printCert, setPrintCert] = useState<WithholdingCertificate | null>(null);
  useDialogA11y<HTMLDivElement>(Boolean(printCert), () => setPrintCert(null), '[data-dialog="withholding-print"]');

  // Create form state
  const [formDirection, setFormDirection] = useState<'CLIENT' | 'FOURNISSEUR'>('CLIENT');
  const [formPartyId, setFormPartyId] = useState('');
  const [formPartyName, setFormPartyName] = useState('');
  const [formMatricule, setFormMatricule] = useState('');
  const [formAddress, setFormAddress] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formCertNumber, setFormCertNumber] = useState('');
  const [formDate, setFormDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [formInvoiceRef, setFormInvoiceRef] = useState('');
  const [formGrossAmount, setFormGrossAmount] = useState('');
  const [formRate, setFormRate] = useState<number>(1);
  const [formNotes, setFormNotes] = useState('');
  const [formTejOperationCode, setFormTejOperationCode] = useState('');
  const [formIdType, setFormIdType] = useState<'MF' | 'CIN' | 'PASSPORT' | 'RESIDENCE' | 'OTHER'>('MF');
  const [formCategory, setFormCategory] = useState<'PP' | 'PM' | ''>('');
  const [formResident, setFormResident] = useState(true);
  const [formBirthDate, setFormBirthDate] = useState('');
  const [formCountry, setFormCountry] = useState('TN');
  const [formActivity, setFormActivity] = useState('');
  const [formFiscalYear, setFormFiscalYear] = useState(String(new Date().getFullYear()));
  const [formCnpc, setFormCnpc] = useState(false);
  const [formPCharge, setFormPCharge] = useState(false);
  const [formHt, setFormHt] = useState('');
  const [formVat, setFormVat] = useState('');
  const [formTtc, setFormTtc] = useState('');
  const [formVatRate, setFormVatRate] = useState('');
  const [formTaxes, setFormTaxes] = useState<Array<{ code: string; taux: string; amount: string }>>([]);

  // Edit / cancel lifecycle state
  const [editCert, setEditCert] = useState<WithholdingCertificate | null>(null);
  useDialogA11y<HTMLDivElement>(Boolean(editCert), () => setEditCert(null), '[data-dialog="withholding-edit"]');
  const [editForm, setEditForm] = useState<TejEditForm | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [cancelCert, setCancelCert] = useState<WithholdingCertificate | null>(null);
  useDialogA11y<HTMLDivElement>(Boolean(cancelCert), () => setCancelCert(null), '[data-dialog="withholding-cancel"]');
  const [cancelReason, setCancelReason] = useState('');
  const [cancelSaving, setCancelSaving] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const openEditCertificate = (cert: WithholdingCertificate) => {
    setEditCert(cert);
    setEditError(null);
    setEditForm({
      tej_operation_code: cert.tej_operation_code || '',
      beneficiary_id_type: cert.beneficiary_id_type || 'MF',
      beneficiary_category: cert.beneficiary_category || '',
      beneficiary_resident: cert.beneficiary_resident !== 0,
      beneficiary_birth_date: cert.beneficiary_birth_date || '',
      beneficiary_country: cert.beneficiary_country || 'TN',
      beneficiary_activity: cert.beneficiary_activity || '',
      beneficiary_phone: cert.beneficiary_phone || '',
      fiscal_year: cert.fiscal_year || cert.operation_date.slice(0, 4),
      cnpc: cert.cnpc === 1,
      p_charge: cert.p_charge === 1,
      ht_amount: cert.ht_amount === null || cert.ht_amount === undefined ? '' : String(cert.ht_amount),
      vat_rate: cert.vat_rate === null || cert.vat_rate === undefined ? '' : String(cert.vat_rate),
      vat_amount: cert.vat_amount === null || cert.vat_amount === undefined ? '' : String(cert.vat_amount),
      ttc_amount: cert.ttc_amount === null || cert.ttc_amount === undefined ? '' : String(cert.ttc_amount),
      notes: cert.notes || '',
      taxes: parseCertificateTaxes(cert.tej_taxes_json)
    });
  };

  const openCancelCertificate = (cert: WithholdingCertificate) => {
    setCancelCert(cert);
    setCancelReason('');
    setCancelError(null);
  };

  const updateEditField = <K extends keyof TejEditForm>(key: K, value: TejEditForm[K]) => {
    setEditForm(prev => (prev ? { ...prev, [key]: value } : prev));
  };

  const loadDeclarations = () => {
    setDeclarationLoading(true);
    fetch('/api/withholding/declarations?limit=24')
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data)) setDeclarations(data);
      })
      .catch(err => {
        console.warn('Failed to load TEJ declarations:', err);
      })
      .finally(() => setDeclarationLoading(false));
  };

  const loadCertificates = () => {
    setLoading(true);
    fetch('/api/withholding')
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data)) {
          setCertificates(data);
        }
      })
      .catch(err => {
        console.warn('Failed to load withholding certificates:', err);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadCertificates();
    loadDeclarations();
  }, []);

  const showFeedback = (message: string, isError = false) => {
    setActionFeedback({ message, isError });
    setTimeout(() => setActionFeedback(null), 4000);
  };

  // Filtered certificates
  const filtered = certificates.filter(c => {
    if (selectedDirection !== 'ALL') {
      const targetType = selectedDirection === 'CLIENT' ? 'CUSTOMER' : 'SUPPLIER';
      if (c.party_type !== targetType) return false;
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      const numMatch = c.certificate_number?.toLowerCase().includes(q);
      const partyMatch = c.party_name?.toLowerCase().includes(q);
      const mfMatch = c.party_tax_id?.toLowerCase().includes(q);
      const invMatch = c.invoice_reference?.toLowerCase().includes(q);
      if (!numMatch && !partyMatch && !mfMatch && !invMatch) return false;
    }
    return true;
  });

  const totalGross = filtered.reduce((sum, c) => sum + (c.gross_amount || 0), 0);
  const totalWithheld = filtered.reduce((sum, c) => sum + (c.withheld_amount || 0), 0);
  const totalNet = filtered.reduce((sum, c) => sum + (c.net_amount || 0), 0);

  const openCreateModal = () => {
    setFormDirection('FOURNISSEUR');
    setFormPartyId('');
    setFormPartyName('');
    setFormMatricule('');
    setFormAddress('');
    setFormEmail('');
    setFormPhone('');
    setFormCertNumber('');
    setFormDate(new Date().toISOString().split('T')[0]);
    setFormInvoiceRef('');
    setFormGrossAmount('');
    setFormRate(1);
    setFormNotes('');
    setFormTejOperationCode('');
    setFormIdType('MF');
    setFormCategory('');
    setFormResident(true);
    setFormBirthDate('');
    setFormCountry('TN');
    setFormActivity('');
    setFormFiscalYear(String(new Date().getFullYear()));
    setFormCnpc(false);
    setFormPCharge(false);
    setFormHt('');
    setFormVat('');
    setFormTtc('');
    setFormVatRate('');
    setFormTaxes([]);
    setIsCreateModalOpen(true);
  };

  const formMfInfo = parseTunisianMf(formMatricule);

  const applyMfValue = (value: string) => {
    setFormMatricule(value);
    const info = parseTunisianMf(value);
    if (info.category) setFormCategory(info.category);
    if (info.core) setFormIdType('MF');
  };

  const handlePartySelect = (id: string) => {
    setFormPartyId(id);
    if (formDirection === 'CLIENT') {
      const c = customers.find(x => x.id === id);
      if (c) {
        setFormPartyName(c.name);
        applyMfValue(c.matricule_fiscal || '');
        setFormAddress(c.address || '');
        setFormEmail(c.email || '');
        setFormPhone(c.phone || '');
      }
    } else {
      const s = suppliers.find(x => x.id === id);
      if (s) {
        setFormPartyName(s.name);
        applyMfValue(s.matricule_fiscal || '');
        setFormAddress(s.address || '');
        setFormEmail(s.email || '');
        setFormPhone(s.phone || '');
      }
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const gross = parseFloat(formGrossAmount);
    if (isNaN(gross) || gross <= 0) {
      showFeedback('Montant brut invalide.', true);
      return;
    }

    try {
      const clientRequestId = keyFor(JSON.stringify({
        direction: formDirection,
        party_id: formPartyId,
        party_name: formPartyName.trim(),
        operation_date: formDate,
        invoice_reference: formInvoiceRef.trim(),
        gross_amount: gross,
        rate_percent: formRate
      }));
      const res = await fetch('/api/withholding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_request_id: clientRequestId,
          certificate_number: formCertNumber.trim() || undefined,
          direction: formDirection === 'CLIENT' ? 'RECEIVED' : 'ISSUED',
          party_type: formDirection === 'CLIENT' ? 'CUSTOMER' : 'SUPPLIER',
          party_id: formPartyId || null,
          party_name: formPartyName.trim(),
          party_tax_id: formIdType === 'MF'
            ? (formMfInfo.core || formMatricule.trim() || null)
            : (formMatricule.trim() || null),
          party_address: formAddress.trim() || null,
          party_email: formEmail.trim() || null,
          operation_date: formDate,
          invoice_reference: formInvoiceRef.trim() || null,
          gross_amount: gross,
          rate_percent: formRate,
          notes: formNotes.trim() || null,
          ...(formDirection === 'FOURNISSEUR'
            ? {
                tej_operation_code: formTejOperationCode || null,
                beneficiary_id_type: formIdType,
                beneficiary_category: formCategory || null,
                beneficiary_resident: formResident ? 1 : 0,
                beneficiary_birth_date: formBirthDate || null,
                beneficiary_country: formCountry || null,
                beneficiary_activity: formActivity.trim() || null,
                beneficiary_phone: formPhone.trim() || null,
                fiscal_year: formFiscalYear || formDate.slice(0, 4),
                cnpc: formCnpc ? 1 : 0,
                p_charge: formPCharge ? 1 : 0,
                ht_amount: formHt.trim() === '' ? undefined : Number(formHt),
                vat_rate: formVatRate.trim() === '' ? undefined : Number(formVatRate),
                vat_amount: formVat.trim() === '' ? undefined : Number(formVat),
                ttc_amount: formTtc.trim() === '' ? undefined : Number(formTtc),
                tej_taxes: formTaxes
                  .filter(tax => tax.code.trim() !== '' && tax.amount.trim() !== '')
                  .map(tax => ({
                    code: tax.code.trim(),
                    ...(tax.taux.trim() !== '' ? { taux: Number(tax.taux) } : {}),
                    amount: Number(tax.amount)
                  }))
              }
            : {})
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Erreur lors de la création du certificat.');
      }

      clearRequestKey();
      showFeedback('Certificat de retenue à la source enregistré.');
      setIsCreateModalOpen(false);
      // Reset form
      setFormCertNumber('');
      setFormGrossAmount('');
      setFormInvoiceRef('');
      setFormNotes('');
      setFormTejOperationCode('');
      setFormHt('');
      setFormVat('');
      setFormTtc('');
      setFormVatRate('');
      setFormTaxes([]);
      loadCertificates();
      loadDeclarations();
      onRefreshData?.();
    } catch (err: any) {
      showFeedback(err.message, true);
    }
  };

  const saveCertificateEdit = async () => {
    if (!editCert || !editForm) return;
    const incompleteTax = editForm.taxes.some(tax => {
      const hasCode = tax.code.trim() !== '';
      const hasAmount = tax.amount.trim() !== '';
      return hasCode !== hasAmount;
    });
    if (incompleteTax) {
      setEditError('Complétez le code et le montant de chaque taxe additionnelle.');
      return;
    }

    setEditSaving(true);
    setEditError(null);
    try {
      const taxes = editForm.taxes
        .filter(tax => tax.code.trim() !== '' && tax.amount.trim() !== '')
        .map(tax => ({
          code: tax.code.trim(),
          ...(tax.taux.trim() !== '' ? { taux: Number(tax.taux) } : {}),
          amount: Number(tax.amount)
        }));
      const res = await fetch(`/api/withholding/${editCert.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tej_operation_code: editForm.tej_operation_code || null,
          beneficiary_id_type: editForm.beneficiary_id_type,
          beneficiary_category: editForm.beneficiary_category || null,
          beneficiary_resident: editForm.beneficiary_resident ? 1 : 0,
          beneficiary_birth_date: editForm.beneficiary_birth_date || null,
          beneficiary_country: editForm.beneficiary_country.trim() || null,
          beneficiary_activity: editForm.beneficiary_activity.trim() || null,
          beneficiary_phone: editForm.beneficiary_phone.trim() || null,
          fiscal_year: editForm.fiscal_year.trim(),
          cnpc: editForm.cnpc ? 1 : 0,
          p_charge: editForm.p_charge ? 1 : 0,
          ht_amount: editForm.ht_amount.trim() === '' ? null : Number(editForm.ht_amount),
          vat_rate: editForm.vat_rate.trim() === '' ? null : Number(editForm.vat_rate),
          vat_amount: editForm.vat_amount.trim() === '' ? null : Number(editForm.vat_amount),
          ttc_amount: editForm.ttc_amount.trim() === '' ? null : Number(editForm.ttc_amount),
          tej_taxes: taxes,
          notes: editForm.notes.trim() || null
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Modification du certificat impossible.');
      setEditCert(null);
      setEditForm(null);
      showFeedback(
        `Certificat ${editCert.certificate_number} mis à jour` +
        (data.tej_action === 'MODIFY' ? ' — déclaration rectificative en attente.' : '.')
      );
      loadCertificates();
      loadDeclarations();
    } catch (err: any) {
      setEditError(err.message || 'Modification du certificat impossible.');
    } finally {
      setEditSaving(false);
    }
  };

  const confirmCancelCertificate = async () => {
    if (!cancelCert) return;
    const reason = cancelReason.trim();
    if (reason.length < 3) {
      setCancelError('Indiquez un motif d’annulation (3 caractères minimum).');
      return;
    }
    setCancelSaving(true);
    setCancelError(null);
    try {
      const notes = [
        cancelCert.notes || '',
        `[Annulation ${new Date().toLocaleDateString('fr-FR')}] ${reason}`
      ].filter(Boolean).join('\n');
      const res = await fetch(`/api/withholding/${cancelCert.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'CANCELLED', notes })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Annulation du certificat impossible.');
      const needsDeclaration = data.tej_action === 'CANCEL';
      showFeedback(
        needsDeclaration
          ? `Certificat ${cancelCert.certificate_number} annulé — déclaration AnnulerCertificats en attente.`
          : `Certificat ${cancelCert.certificate_number} annulé.`
      );
      setCancelCert(null);
      setCancelReason('');
      loadCertificates();
      loadDeclarations();
    } catch (err: any) {
      setCancelError(err.message || 'Annulation du certificat impossible.');
    } finally {
      setCancelSaving(false);
    }
  };

  const downloadDeclarationXml = async (declaration: Pick<TejDeclaration, 'id' | 'year' | 'month' | 'acte_depot'>) => {
    try {
      const res = await fetch(`/api/withholding/declarations/${declaration.id}/xml`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Téléchargement TEJ impossible.');
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `TEJ-${declaration.year}-${String(declaration.month).padStart(2, '0')}-${declaration.acte_depot === 1 ? 'R' : 'I'}.xml`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err: any) {
      showFeedback(err.message, true);
    }
  };

  const handleExportXML = async () => {
    const [year, month] = exportMonth.split('-').map(Number);
    if (!year || !month) {
      showFeedback('Choisissez un mois TEJ valide.', true);
      return;
    }
    setDeclarationLoading(true);
    try {
      const res = await fetch('/api/withholding/declarations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, month })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const details = Array.isArray(data.details) && data.details.length > 0
          ? ` ${data.details.slice(0, 3).join(' · ')}`
          : '';
        throw new Error(`${data.error || 'Génération TEJ impossible.'}${details}`);
      }

      await downloadDeclarationXml(data);

      showFeedback(
        `Déclaration ${data.acte_depot === 1 ? 'rectificative' : 'initiale'} ${year}-${String(month).padStart(2, '0')} générée ` +
        `(+${data.add_count} / ~${data.modify_count} / −${data.cancel_count}).`
      );
      loadDeclarations();
      loadCertificates();
    } catch (err: any) {
      showFeedback(err.message, true);
    } finally {
      setDeclarationLoading(false);
    }
  };

  const [declarationAction, setDeclarationAction] = useState<{
    declaration: TejDeclaration;
    status: 'FILED' | 'ACCEPTED' | 'REJECTED';
  } | null>(null);
  useDialogA11y<HTMLDivElement>(Boolean(declarationAction), () => setDeclarationAction(null), '[data-dialog="withholding-declaration"]');
  const [declarationReference, setDeclarationReference] = useState('');
  const [declarationReason, setDeclarationReason] = useState('');

  const openDeclarationAction = (
    declaration: TejDeclaration,
    status: 'FILED' | 'ACCEPTED' | 'REJECTED'
  ) => {
    setDeclarationAction({ declaration, status });
    setDeclarationReference(declaration.portal_reference || '');
    setDeclarationReason('');
  };

  const submitDeclarationAction = async () => {
    if (!declarationAction) return;
    const { declaration, status } = declarationAction;
    const rejectionReason = declarationReason.trim();
    if (status === 'REJECTED' && rejectionReason.length < 3) {
      showFeedback('Le motif du rejet est obligatoire.', true);
      return;
    }

    setDeclarationLoading(true);
    try {
      const res = await fetch(`/api/withholding/declarations/${declaration.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          ...(declarationReference.trim() ? { portal_reference: declarationReference.trim() } : {}),
          ...(status === 'REJECTED' ? { rejection_reason: rejectionReason } : {})
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Mise à jour du statut TEJ impossible.');
      const statusLabel = status === 'FILED' ? 'déposée' : status === 'ACCEPTED' ? 'acceptée' : 'rejetée';
      showFeedback(
        `Déclaration ${declaration.year}-${String(declaration.month).padStart(2, '0')} : ${statusLabel}.`
      );
      setDeclarationAction(null);
      loadDeclarations();
      loadCertificates();
    } catch (err: any) {
      showFeedback(err.message, true);
    } finally {
      setDeclarationLoading(false);
    }
  };

  const handleSendEmail = async (cert: WithholdingCertificate) => {
    const email = prompt('Adresse email du destinataire :', cert.party_email || '');
    if (!email || !email.includes('@')) return;

    try {
      const res = await fetch(`/api/withholding/${cert.id}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Échec d\'envoi email');
      showFeedback(data.message || 'Email envoyé avec succès.');
    } catch (err: any) {
      showFeedback(err.message, true);
    }
  };

  return (
    <div className="flex-1 flex flex-col p-4 sm:p-6 space-y-5 bg-background text-on-surface overflow-y-auto">
      {/* Top Banner & Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-on-surface flex items-center gap-2">
            <FileText className="w-6 h-6 text-emerald-400" />
            <span>Retenue à la Source — Plateforme TEJ</span>
          </h1>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-0.5">
            Certificats fiscaux tunisiens (1.5%, 5%, 10%, 15%), archivage légal et préparation TEJ.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {readOnly && (
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-200">
              <AlertCircle className="w-3.5 h-3.5" />
              Module TEJ désactivé — consultation seule
            </span>
          )}
          <div className="flex items-center bg-surface-container border border-surface-container-highest/60 rounded-xl px-2.5 py-1 text-xs shadow-xs">
            <span className="text-on-surface-variant font-semibold mr-1.5">Mois TEJ:</span>
            <input
              type="month"
              value={exportMonth}
              onChange={e => setExportMonth(e.target.value)}
              className="text-xs font-bold text-on-surface bg-transparent outline-none"
            />
          </div>
          {!readOnly && (
            <>
          <button
            type="button"
            onClick={() => void handleExportXML()}
            disabled={declarationLoading}
            className="flex items-center gap-1.5 px-3 py-2 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all shadow-xs min-h-[44px]"
            title="Générer la déclaration TEJ officielle (brouillon) pour le mois sélectionné"
          >
            <Download className="w-4 h-4" />
            <span>XML TEJ</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition-all shadow-md min-h-[44px]"
          >
            <Plus className="w-4 h-4" />
            <span>Nouveau Certificat</span>
          </button>
            </>
          )}
        </div>
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-200">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          <strong>Déclaration TEJ — brouillon.</strong> Le fichier est généré au format officiel
          septembre 2026 (<code>DeclarationsRS</code>, montants en millimes, dates JJ/MM/AAAA) et
          validé contre le XSD. Les taux, codes d’opération et bases restent à confirmer par le
          registre légal avant tout dépôt.
        </span>
      </div>

      {/* TEJ declaration snapshots and portal lifecycle */}
      <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl p-4 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-black uppercase tracking-wider text-on-surface">Déclarations TEJ générées</h2>
            <p className="text-[11px] text-on-surface-variant mt-0.5">
              Chaque fichier est figé avec son empreinte SHA-256. Le dépôt, l’acceptation ou le rejet se tracent ici.
            </p>
          </div>
          <button
            type="button"
            onClick={loadDeclarations}
            disabled={declarationLoading}
            className="min-h-[36px] px-3 rounded-xl border border-surface-container-highest/60 text-[11px] font-bold text-on-surface hover:bg-surface-container-high disabled:opacity-50"
          >
            Actualiser
          </button>
        </div>

        <div className="mt-3 space-y-2">
          {declarations.length === 0 && (
            <p className="text-xs text-on-surface-variant">
              {declarationLoading ? 'Chargement des déclarations…' : 'Aucune déclaration TEJ générée pour le moment.'}
            </p>
          )}
          {declarations.map(declaration => (
            <div
              key={declaration.id}
              className="rounded-xl border border-surface-container-highest/60 bg-surface-container-low p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-black text-sm text-on-surface">
                    {declaration.year}-{String(declaration.month).padStart(2, '0')}
                  </span>
                  <span className="text-[10px] font-bold uppercase text-on-surface-variant">
                    {declaration.acte_depot === 1 ? 'Rectificative' : 'Initiale'}
                  </span>
                  <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${declarationStatusClass(declaration.status)}`}>
                    {TEJ_DECLARATION_STATUS_LABELS[declaration.status] || declaration.status}
                  </span>
                </div>
                <div className="text-[10px] text-on-surface-variant mt-1">
                  +{declaration.add_count} ajout(s) · ~{declaration.modify_count} modification(s) · −{declaration.cancel_count} annulation(s)
                  {' · '}Générée le {formatDate(declaration.generated_at)}
                  {' · '}<span className="font-mono">{declaration.file_hash.slice(0, 12)}…</span>
                  {declaration.portal_reference ? ` · Réf. ${declaration.portal_reference}` : ''}
                </div>
                {declaration.rejection_reason && (
                  <div className="text-[10px] text-rose-300 mt-1">Motif du rejet : {declaration.rejection_reason}</div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void downloadDeclarationXml(declaration)}
                  className="min-h-[36px] px-3 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-[10px] font-bold text-on-surface inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> XML
                </button>
                {!readOnly && declaration.status === 'GENERATED' && (
                  <>
                    <button
                      type="button"
                      onClick={() => openDeclarationAction(declaration, 'FILED')}
                      className="min-h-[36px] px-3 rounded-lg bg-sky-500/15 border border-sky-500/30 text-[10px] font-bold text-sky-300 hover:bg-sky-500/25"
                    >
                      Déposée
                    </button>
                    <button
                      type="button"
                      onClick={() => openDeclarationAction(declaration, 'REJECTED')}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[10px] font-bold text-rose-300 hover:bg-rose-500/20"
                    >
                      Rejetée
                    </button>
                  </>
                )}
                {!readOnly && declaration.status === 'FILED' && (
                  <>
                    <button
                      type="button"
                      onClick={() => openDeclarationAction(declaration, 'ACCEPTED')}
                      className="min-h-[36px] px-3 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      Acceptée
                    </button>
                    <button
                      type="button"
                      onClick={() => openDeclarationAction(declaration, 'REJECTED')}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[10px] font-bold text-rose-300 hover:bg-rose-500/20"
                    >
                      Rejetée
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {actionFeedback && (
        <div className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
          actionFeedback.isError
            ? 'bg-rose-500/10 border-rose-500/20 text-rose-300'
            : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
        }`}>
          {actionFeedback.isError ? <AlertCircle className="w-4 h-4 text-rose-400" /> : <CheckCircle className="w-4 h-4 text-emerald-400" />}
          <span>{actionFeedback.message}</span>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-on-surface-variant uppercase tracking-wider block">Total Brut (TTC)</span>
          <span className="text-xl sm:text-2xl font-black text-on-surface font-mono mt-1 block">
            {formatMoney(totalGross)}
          </span>
          <span className="text-pos-badge text-on-surface-variant mt-1 block">{filtered.length} certificat(s)</span>
        </div>
        <div className="bg-surface-container border border-amber-500/20 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-amber-400 uppercase tracking-wider block">Total Retenue à la Source</span>
          <span className="text-xl sm:text-2xl font-black text-amber-400 font-mono mt-1 block">
            {formatMoney(totalWithheld)}
          </span>
          <span className="text-pos-badge text-amber-300 font-semibold mt-1 block">À déclarer via TEJ</span>
        </div>
        <div className="bg-surface-container border border-emerald-500/20 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-emerald-400 uppercase tracking-wider block">Total Net Payé</span>
          <span className="text-xl sm:text-2xl font-black text-emerald-400 font-mono mt-1 block">
            {formatMoney(totalNet)}
          </span>
          <span className="text-pos-badge text-emerald-300 font-semibold mt-1 block">Montant après retenue</span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl p-3 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-xs">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-on-surface-variant absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Rechercher par N°, Tiers, MF, Facture..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-surface-container-highest/60 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none bg-surface-container-high text-on-surface"
          />
        </div>

        <div className="flex items-center gap-1.5 w-full sm:w-auto">
          {(['ALL', 'CLIENT', 'FOURNISSEUR'] as const).map(dir => (
            <button
              key={dir}
              type="button"
              onClick={() => setSelectedDirection(dir)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors min-h-[44px] ${
                selectedDirection === dir
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest'
              }`}
            >
              {dir === 'ALL' ? 'Tous' : dir === 'CLIENT' ? 'Clients' : 'Fournisseurs'}
            </button>
          ))}
        </div>
      </div>

      {/* Table of Certificates */}
      <div className="bg-surface-container border border-surface-container-highest/60 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-container-high border-b border-surface-container-highest/60 text-on-surface-variant font-bold uppercase tracking-wider">
              <tr>
                <th className="p-3">N° Certificat</th>
                <th className="p-3">Date</th>
                <th className="p-3">Tiers & Matricule Fiscal</th>
                <th className="p-3">Facture Réf.</th>
                <th className="p-3 text-right">Montant Brut</th>
                <th className="p-3 text-center">Taux RS</th>
                <th className="p-3 text-right">Montant Retenu</th>
                <th className="p-3 text-right">Net</th>
                <th className="p-3 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {filtered.map(cert => (
                <tr key={cert.id} className="hover:bg-surface-container-high/40 transition-colors">
                  <td className="p-3 font-mono font-bold text-on-surface">
                    {cert.certificate_number}
                    <div className="text-[9px] font-sans font-semibold text-on-surface-variant">
                      {cert.tej_operation_code || 'TEJ à compléter'}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-[9px] font-sans">
                      <span className="px-1.5 py-0.5 rounded bg-surface-container-high text-on-surface-variant font-bold uppercase">
                        {cert.tej_status || 'DRAFT'}
                      </span>
                      {cert.status === 'CANCELLED' && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 font-bold uppercase">
                          Annulé
                        </span>
                      )}
                      {cert.tej_action && (
                        <span className={`px-1.5 py-0.5 rounded border font-bold ${
                          cert.tej_action === 'CANCEL'
                            ? 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                            : cert.tej_action === 'MODIFY'
                            ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                            : 'bg-sky-500/10 text-sky-300 border-sky-500/30'
                        }`}>
                          {TEJ_ACTION_LABELS[cert.tej_action] || cert.tej_action}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="p-3 text-on-surface-variant whitespace-nowrap">{formatDate(cert.operation_date)}</td>
                  <td className="p-3">
                    <div className="font-bold text-on-surface">{cert.party_name}</div>
                    <div className="text-pos-badge text-on-surface-variant font-mono">
                      {cert.party_tax_id || 'Sans MF'} [{cert.party_type === 'CUSTOMER' ? 'Client' : 'Fournisseur'}]
                    </div>
                  </td>
                  <td className="p-3 font-mono text-on-surface-variant">{cert.invoice_reference || '—'}</td>
                  <td className="p-3 font-mono font-bold text-on-surface text-right">{formatMoney(cert.gross_amount)}</td>
                  <td className="p-3 text-center">
                    <span className="px-2 py-0.5 rounded-full font-bold bg-amber-500/20 text-amber-300 text-pos-badge border border-amber-500/30">
                      {cert.rate_percent}%
                    </span>
                  </td>
                  <td className="p-3 font-mono font-black text-amber-400 text-right">{formatMoney(cert.withheld_amount)}</td>
                  <td className="p-3 font-mono font-bold text-emerald-400 text-right">{formatMoney(cert.net_amount)}</td>
                  <td className="p-3">
                    <div className="flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPrintCert(cert)}
                        className="p-1.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface rounded-lg transition-colors min-w-[36px] min-h-[36px] flex items-center justify-center"
                        title="Imprimer le certificat officiel"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      {!readOnly && (
                        <>
                      <button
                        type="button"
                        onClick={() => handleSendEmail(cert)}
                        className="p-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 rounded-lg transition-colors min-w-[36px] min-h-[36px] flex items-center justify-center"
                        title="Envoyer le certificat par email au tiers"
                      >
                        <Mail className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditCertificate(cert)}
                        className="p-1.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface rounded-lg transition-colors min-w-[36px] min-h-[36px] flex items-center justify-center"
                        title="Modifier les données TEJ"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {cert.status !== 'CANCELLED' && (
                        <button
                          type="button"
                          onClick={() => openCancelCertificate(cert)}
                          className="p-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 rounded-lg transition-colors min-w-[36px] min-h-[36px] flex items-center justify-center"
                          title="Annuler le certificat"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-on-surface-variant">
                    {loading ? 'Chargement des certificats...' : 'Aucun certificat de retenue à la source trouvé.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Printable Certificate Modal */}
      {printCert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div data-dialog="withholding-print" className="bg-surface-container rounded-2xl shadow-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto border border-surface-container-highest/60 text-on-surface">
            <div className="flex items-center justify-between pb-3 border-b border-surface-container-highest/60">
              <h3 className="text-base font-bold text-on-surface">
                Certificat de Retenue à la Source (Aperçu Officiel)
              </h3>
              <button
                onClick={() => setPrintCert(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center p-1 rounded-lg hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Official Tunisian Certificate Template */}
            <div className="printable-document border border-slate-800 p-6 space-y-4 text-xs font-serif bg-white" id="official-cert-print">
              <div className="text-center space-y-1">
                <h2 className="text-sm font-bold tracking-widest uppercase">RÉPUBLIQUE TUNISIENNE</h2>
                <h3 className="text-xs font-semibold">MINISTÈRE DES FINANCES — DIRECTION GÉNÉRALE DES IMPÔTS</h3>
                <h1 className="text-base font-bold uppercase underline pt-2">
                  CERTIFICAT DE RETENUE À LA SOURCE
                </h1>
                <p className="text-pos-badge font-mono">N° {printCert.certificate_number} — Date : {formatDate(printCert.operation_date)}</p>
              </div>

              <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-300">
                <div className="space-y-1">
                  <span className="font-bold underline">BÉNÉFICIAIRE (Tiers) :</span>
                  <div><strong>Nom / Raison :</strong> {printCert.party_name}</div>
                  <div><strong>Matricule Fiscal :</strong> {printCert.party_tax_id || 'Non renseigné'}</div>
                  <div><strong>Qualité :</strong> {printCert.party_type === 'CUSTOMER' ? 'Client' : 'Fournisseur'}</div>
                </div>
                <div className="space-y-1">
                  <span className="font-bold underline">ORGANISME PAYEUR (Émetteur) :</span>
                  <div><strong>Société :</strong> {getShopInfo().shop_name || DEFAULT_SHOP_NAME}</div>
                  <div><strong>Réf Facture :</strong> {printCert.invoice_reference || 'N/A'}</div>
                </div>
              </div>

              <table className="w-full border-collapse border border-slate-800 mt-4 text-xs">
                <thead>
                  <tr className="bg-slate-100">
                    <th className="border border-slate-800 p-2 text-left">Nature de l'opération</th>
                    <th className="border border-slate-800 p-2 text-right">Montant Brut (TTC)</th>
                    <th className="border border-slate-800 p-2 text-center">Taux</th>
                    <th className="border border-slate-800 p-2 text-right">Montant Retenu</th>
                    <th className="border border-slate-800 p-2 text-right">Montant Net</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border border-slate-800 p-2">Ventes de marchandises / Fournitures / Prestations</td>
                    <td className="border border-slate-800 p-2 text-right font-mono">{formatMoney(printCert.gross_amount)}</td>
                    <td className="border border-slate-800 p-2 text-center font-bold">{printCert.rate_percent}%</td>
                    <td className="border border-slate-800 p-2 text-right font-mono font-bold">{formatMoney(printCert.withheld_amount)}</td>
                    <td className="border border-slate-800 p-2 text-right font-mono font-bold">{formatMoney(printCert.net_amount)}</td>
                  </tr>
                </tbody>
              </table>

              <div className="pt-6 flex justify-between items-end">
                <div className="italic text-pos-badge text-slate-500">
                  Brouillon — à valider avant dépôt sur la plateforme TEJ.
                </div>
                <div className="text-center font-sans space-y-12">
                  <span className="font-bold">Signature et Cachet</span>
                  <div className="border-b border-dotted border-slate-400 w-36"></div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPrintCert(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 font-bold rounded-xl text-xs text-slate-700"
              >
                Fermer
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 font-bold rounded-xl text-xs text-white flex items-center gap-1.5"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimer</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TEJ declaration status dialog */}
      {declarationAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div data-dialog="withholding-declaration" className="bg-surface-container rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4 border border-surface-container-highest/60 text-on-surface">
            <div className="flex items-center justify-between pb-3 border-b border-surface-container-highest/60">
              <h3 className="text-base font-bold text-on-surface">
                Déclaration {declarationAction.declaration.year}-{String(declarationAction.declaration.month).padStart(2, '0')}
              </h3>
              <button
                type="button"
                onClick={() => setDeclarationAction(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center p-1 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-on-surface-variant">
              {declarationAction.status === 'FILED' && 'Confirmez le dépôt du fichier sur la plateforme TEJ.'}
              {declarationAction.status === 'ACCEPTED' && 'Confirmez que la plateforme TEJ a accepté cette déclaration.'}
              {declarationAction.status === 'REJECTED' && 'Indiquez le motif du rejet. Les certificats repasseront en modification.'}
            </p>

            {declarationAction.status !== 'REJECTED' ? (
              <label className="block">
                <span className="text-[11px] font-bold uppercase text-on-surface-variant">
                  Référence TEJ (optionnel)
                </span>
                <input
                  type="text"
                  value={declarationReference}
                  onChange={e => setDeclarationReference(e.target.value)}
                  maxLength={120}
                  placeholder="ex: TEJ-2026-0001"
                  className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm font-mono text-on-surface outline-none focus:border-primary/60"
                />
              </label>
            ) : (
              <label className="block">
                <span className="text-[11px] font-bold uppercase text-on-surface-variant">
                  Motif du rejet *
                </span>
                <textarea
                  rows={3}
                  value={declarationReason}
                  onChange={e => setDeclarationReason(e.target.value)}
                  className="mt-1 w-full p-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-sm text-on-surface outline-none focus:border-primary/60"
                />
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-surface-container-highest/60">
              <button
                type="button"
                onClick={() => setDeclarationAction(null)}
                className="min-h-[44px] px-4 rounded-xl bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-xs font-bold text-on-surface"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void submitDeclarationAction()}
                disabled={declarationLoading}
                className="min-h-[44px] px-4 rounded-xl bg-primary text-on-primary text-xs font-bold disabled:opacity-50"
              >
                Confirmer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TEJ certificate edit modal */}
      {editCert && editForm && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3">
          <div data-dialog="withholding-edit" className="bg-surface-container text-on-surface rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] flex flex-col border border-surface-container-highest/60">
            <div className="px-5 py-4 border-b border-surface-container-highest/60 flex items-center justify-between">
              <div>
                <h2 className="text-base font-black">Modifier le certificat</h2>
                <p className="text-xs text-on-surface-variant font-mono">
                  {editCert.certificate_number} · {editCert.party_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setEditCert(null); setEditForm(null); }}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-high"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">
                {editCert.tej_status === 'FILED' || editCert.tej_status === 'ACCEPTED'
                  ? 'Ce certificat a déjà été déposé. Toute modification crée une déclaration rectificative (ModifierCertificats) à générer et déposer.'
                  : 'Les données du certificat peuvent être corrigées avant le dépôt TEJ.'}
              </div>

              {editError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  {editError}
                </div>
              )}

              <form onSubmit={e => { e.preventDefault(); void saveCertificateEdit(); }} className="space-y-4">
                <label className="block">
                  <span className="text-[11px] font-bold uppercase text-on-surface-variant">Code d’opération TEJ</span>
                  <select
                    value={editForm.tej_operation_code}
                    onChange={e => updateEditField('tej_operation_code', e.target.value)}
                    className="mt-1 w-full p-2.5 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface outline-none focus:border-primary/60"
                  >
                    <option value="">-- Choisir le code officiel --</option>
                    {TEJ_OPERATION_CODES.map(operation => (
                      <option key={operation.code} value={operation.code}>
                        {operation.code} — {operation.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[11px] font-bold uppercase text-on-surface-variant">Type d’identifiant</span>
                    <select
                      value={editForm.beneficiary_id_type}
                      onChange={e => updateEditField('beneficiary_id_type', e.target.value as TejEditForm['beneficiary_id_type'])}
                      className="mt-1 w-full p-2.5 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface outline-none focus:border-primary/60"
                    >
                      <option value="MF">Matricule fiscal</option>
                      <option value="CIN">CIN</option>
                      <option value="PASSPORT">Passeport</option>
                      <option value="RESIDENCE">Carte de séjour</option>
                      <option value="OTHER">Autre identifiant fiscal</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-bold uppercase text-on-surface-variant">Catégorie</span>
                    <select
                      value={editForm.beneficiary_category}
                      onChange={e => updateEditField('beneficiary_category', e.target.value as TejEditForm['beneficiary_category'])}
                      className="mt-1 w-full p-2.5 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface outline-none focus:border-primary/60"
                    >
                      <option value="">-- Choisir --</option>
                      <option value="PM">Personne morale (PM)</option>
                      <option value="PP">Personne physique (PP)</option>
                    </select>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-on-surface-variant">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={editForm.beneficiary_resident} onChange={e => updateEditField('beneficiary_resident', e.target.checked)} />
                    Résident
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={editForm.cnpc} onChange={e => updateEditField('cnpc', e.target.checked)} />
                    CNPC
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={editForm.p_charge} onChange={e => updateEditField('p_charge', e.target.checked)} />
                    Prise en charge
                  </label>
                </div>

                {editForm.beneficiary_id_type !== 'MF' && (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-[11px] font-bold uppercase text-on-surface-variant">Date de naissance</span>
                      <DateInput
                        value={editForm.beneficiary_birth_date}
                        onChange={value => updateEditField('beneficiary_birth_date', value)}
                        valueFormat="ISO"
                        className="mt-1 w-full min-h-[44px]"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-bold uppercase text-on-surface-variant">Pays (ISO)</span>
                      <input
                        type="text"
                        maxLength={3}
                        value={editForm.beneficiary_country}
                        onChange={e => updateEditField('beneficiary_country', e.target.value.toUpperCase())}
                        className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-xs font-mono text-on-surface outline-none focus:border-primary/60"
                      />
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[11px] font-bold uppercase text-on-surface-variant">Activité</span>
                    <input
                      type="text"
                      value={editForm.beneficiary_activity}
                      onChange={e => updateEditField('beneficiary_activity', e.target.value)}
                      className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface outline-none focus:border-primary/60"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-bold uppercase text-on-surface-variant">Téléphone</span>
                    <input
                      type="text"
                      value={editForm.beneficiary_phone}
                      onChange={e => updateEditField('beneficiary_phone', e.target.value)}
                      className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface outline-none focus:border-primary/60"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[11px] font-bold uppercase text-on-surface-variant">Année de facturation</span>
                    <input
                      type="number"
                      min={2000}
                      max={2100}
                      value={editForm.fiscal_year}
                      onChange={e => updateEditField('fiscal_year', e.target.value)}
                      className="mt-1 w-full min-h-[44px] px-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-xs font-mono text-on-surface outline-none focus:border-primary/60"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <label className="block">
                    <span className="text-[10px] font-bold uppercase text-on-surface-variant">HT</span>
                    <input type="number" step="0.001" min="0" value={editForm.ht_amount} onChange={e => updateEditField('ht_amount', e.target.value)} className="mt-1 w-full min-h-[40px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs font-mono text-on-surface outline-none focus:border-primary/60" />
                  </label>
                  <label className="block">
                    <span className="text-[10px] font-bold uppercase text-on-surface-variant">Taux TVA %</span>
                    <input type="number" step="0.01" min="0" max="100" value={editForm.vat_rate} onChange={e => updateEditField('vat_rate', e.target.value)} className="mt-1 w-full min-h-[40px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs font-mono text-on-surface outline-none focus:border-primary/60" />
                  </label>
                  <label className="block">
                    <span className="text-[10px] font-bold uppercase text-on-surface-variant">TVA</span>
                    <input type="number" step="0.001" min="0" value={editForm.vat_amount} onChange={e => updateEditField('vat_amount', e.target.value)} className="mt-1 w-full min-h-[40px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs font-mono text-on-surface outline-none focus:border-primary/60" />
                  </label>
                  <label className="block">
                    <span className="text-[10px] font-bold uppercase text-on-surface-variant">TTC</span>
                    <input type="number" step="0.001" min="0" value={editForm.ttc_amount} onChange={e => updateEditField('ttc_amount', e.target.value)} className="mt-1 w-full min-h-[40px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs font-mono text-on-surface outline-none focus:border-primary/60" />
                  </label>
                </div>

                <div className="space-y-2 border-t border-surface-container-highest/60 pt-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-black uppercase tracking-wider text-emerald-300">Taxes additionnelles TEJ</span>
                    <button
                      type="button"
                      onClick={() => updateEditField('taxes', [...editForm.taxes, { code: '', taux: '', amount: '' }])}
                      className="min-h-[32px] px-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/20"
                    >
                      + Ajouter
                    </button>
                  </div>
                  {editForm.taxes.length === 0 && (
                    <p className="text-[10px] text-on-surface-variant">Aucune taxe additionnelle.</p>
                  )}
                  {editForm.taxes.map((tax, index) => (
                    <div key={index} className="grid grid-cols-12 gap-2 items-end">
                      <input
                        type="text"
                        value={tax.code}
                        onChange={e => {
                          const next = [...editForm.taxes];
                          next[index] = { ...next[index], code: e.target.value.toUpperCase() };
                          updateEditField('taxes', next);
                        }}
                        placeholder="Code"
                        className="col-span-5 min-h-[40px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs font-mono text-on-surface outline-none focus:border-primary/60"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="100"
                        value={tax.taux}
                        onChange={e => {
                          const next = [...editForm.taxes];
                          next[index] = { ...next[index], taux: e.target.value };
                          updateEditField('taxes', next);
                        }}
                        placeholder="Taux %"
                        className="col-span-2 min-h-[40px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs font-mono text-on-surface outline-none focus:border-primary/60"
                      />
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        value={tax.amount}
                        onChange={e => {
                          const next = [...editForm.taxes];
                          next[index] = { ...next[index], amount: e.target.value };
                          updateEditField('taxes', next);
                        }}
                        placeholder="Montant"
                        className="col-span-3 min-h-[40px] px-2 rounded-lg bg-surface-container-low border border-surface-container-highest/60 text-xs font-mono text-on-surface outline-none focus:border-primary/60"
                      />
                      <button
                        type="button"
                        onClick={() => updateEditField('taxes', editForm.taxes.filter((_, i) => i !== index))}
                        className="col-span-2 min-h-[40px] rounded-lg border border-rose-500/30 bg-rose-500/10 text-[10px] font-bold text-rose-300 hover:bg-rose-500/20"
                      >
                        Retirer
                      </button>
                    </div>
                  ))}
                </div>

                <label className="block">
                  <span className="text-[11px] font-bold uppercase text-on-surface-variant">Notes</span>
                  <textarea
                    rows={2}
                    value={editForm.notes}
                    onChange={e => updateEditField('notes', e.target.value)}
                    className="mt-1 w-full p-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface outline-none focus:border-primary/60"
                  />
                </label>

                <div className="flex justify-end gap-2 pt-2 border-t border-surface-container-highest/60">
                  <button
                    type="button"
                    onClick={() => { setEditCert(null); setEditForm(null); }}
                    className="min-h-[44px] px-4 rounded-xl bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-xs font-bold text-on-surface"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={editSaving}
                    className="min-h-[44px] px-4 rounded-xl bg-primary text-on-primary text-xs font-bold disabled:opacity-50"
                  >
                    {editSaving ? 'Enregistrement…' : 'Enregistrer'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* TEJ certificate cancellation modal */}
      {cancelCert && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3">
          <div data-dialog="withholding-cancel" className="bg-surface-container text-on-surface rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4 border border-surface-container-highest/60">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-black">Annuler le certificat</h2>
              <button
                type="button"
                onClick={() => setCancelCert(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-surface-container-high"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              <strong>{cancelCert.certificate_number}</strong> · {cancelCert.party_name}
              <p className="mt-1">
                {cancelCert.tej_status === 'FILED' || cancelCert.tej_status === 'ACCEPTED'
                  ? 'Ce certificat a déjà été déposé. Une déclaration AnnulerCertificats sera mise en attente pour régularisation.'
                  : 'Ce certificat n’a pas encore été déposé. Il sera annulé sans déclaration TEJ.'}
              </p>
            </div>

            {cancelError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs font-semibold text-rose-300">
                {cancelError}
              </div>
            )}

            <label className="block">
              <span className="text-[11px] font-bold uppercase text-on-surface-variant">Motif d’annulation *</span>
              <textarea
                rows={3}
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
                className="mt-1 w-full p-3 rounded-xl bg-surface-container-low border border-surface-container-highest/60 text-xs text-on-surface outline-none focus:border-primary/60"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelCert(null)}
                className="min-h-[44px] px-4 rounded-xl bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-xs font-bold text-on-surface"
              >
                Retour
              </button>
              <button
                type="button"
                onClick={() => void confirmCancelCertificate()}
                disabled={cancelSaving || cancelReason.trim().length < 3}
                className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold disabled:opacity-50"
              >
                {cancelSaving ? 'Annulation…' : 'Confirmer l’annulation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Certificate Modal */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div data-dialog="withholding-create" className="bg-surface-container rounded-2xl shadow-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto border border-surface-container-highest/60 text-on-surface">
            <div className="flex items-center justify-between pb-3 border-b border-surface-container-highest/60">
              <h3 className="text-base font-bold text-on-surface">
                Créer un Certificat de Retenue à la Source
              </h3>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center p-1 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Sens de l'opération *</label>
                  <select
                    value={formDirection}
                    onChange={e => {
                      setFormDirection(e.target.value as any);
                      setFormPartyId('');
                      setFormPartyName('');
                      setFormMatricule('');
                    }}
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-semibold bg-surface-container-high text-on-surface focus:outline-none"
                  >
                    <option value="CLIENT">Client (Retenue effectuée par le client)</option>
                    <option value="FOURNISSEUR">Fournisseur (Retenue effectuée à la source)</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">N° Certificat (optionnel)</label>
                  <input
                    type="text"
                    value={formCertNumber}
                    onChange={e => setFormCertNumber(e.target.value)}
                    placeholder="ex: 39665 ou FAC-2026-0045"
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                  />
                  <p className="text-[10px] text-on-surface-variant mt-1">
                    Convention comptable : utilisez le n° de facture. Il doit rester unique ; ajoutez un suffixe si plusieurs certificats concernent la même facture.
                  </p>
                  {formInvoiceRef.trim() && (
                    formCertNumber.trim() === formInvoiceRef.trim() ? (
                      <span className="inline-block mt-1 text-[10px] font-bold text-emerald-300">
                        N° certificat = n° facture
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setFormCertNumber(formInvoiceRef.trim())}
                        className="mt-1 text-[10px] font-bold text-primary hover:underline"
                      >
                        Utiliser la réf. facture ({formInvoiceRef.trim()})
                      </button>
                    )
                  )}
                </div>
              </div>

              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Sélectionner un tiers existant :</label>
                <select
                  value={formPartyId}
                  onChange={e => handlePartySelect(e.target.value)}
                  className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-semibold bg-surface-container-high text-on-surface focus:outline-none"
                >
                  <option value="">Sélectionner dans la liste...</option>
                  {formDirection === 'CLIENT'
                    ? customers.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.matricule_fiscal ? `(MF: ${c.matricule_fiscal})` : ''}
                        </option>
                      ))
                    : suppliers.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.name} {s.matricule_fiscal ? `(MF: ${s.matricule_fiscal})` : ''}
                        </option>
                      ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Nom / Raison Sociale *</label>
                  <input
                    type="text"
                    required
                    value={formPartyName}
                    onChange={e => setFormPartyName(e.target.value)}
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-bold bg-surface-container-high text-on-surface focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Matricule Fiscal</label>
                  <input
                    type="text"
                    value={formMatricule}
                    onChange={e => applyMfValue(e.target.value)}
                    placeholder="ex: 1168830/P/A/M/000 ou 1168830P"
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono bg-surface-container-high text-on-surface focus:outline-none"
                  />
                  {formMfInfo.category && (
                    <p className="mt-1 text-[10px] font-semibold text-emerald-300">
                      MF complet : catégorie {formMfInfo.categoryCode} → {formMfInfo.category}
                      {formMfInfo.core ? ` · identifiant TEJ : ${formMfInfo.core}` : ''}
                    </p>
                  )}
                  {formMfInfo.isFull && !formMfInfo.category && (
                    <p className="mt-1 text-[10px] font-semibold text-amber-300">
                      {formMfInfo.categoryLabel || 'Catégorie PP/PM à confirmer.'}
                    </p>
                  )}
                  {!formMfInfo.isFull && formMfInfo.core && (
                    <p className="mt-1 text-[10px] text-on-surface-variant">
                      MF court : catégorie PP/PM non déterminable. Utilisez le MF complet à 13 caractères.
                    </p>
                  )}
                  {formMfInfo.normalized && !formMfInfo.isValid && formMfInfo.issues.length > 0 && (
                    <p className="mt-1 text-[10px] text-rose-300">{formMfInfo.issues[0]}</p>
                  )}
                  {formMfInfo.category && formCategory && formCategory !== formMfInfo.category && (
                    <p className="mt-1 text-[10px] text-amber-300">
                      Le MF indique {formMfInfo.category}, mais la catégorie sélectionnée est {formCategory}.
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Adresse</label>
                  <input
                    type="text"
                    value={formAddress}
                    onChange={e => setFormAddress(e.target.value)}
                    placeholder="Adresse du tiers"
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Email</label>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={e => setFormEmail(e.target.value)}
                    placeholder="compta@tiers.tn"
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Téléphone</label>
                  <input
                    type="text"
                    value={formPhone}
                    onChange={e => setFormPhone(e.target.value)}
                    placeholder="+216 ..."
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Date du certificat *</label>
                  <DateInput
                    required
                    value={formDate}
                    onChange={setFormDate}
                    valueFormat="ISO"
                    className="w-full min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Réf. Facture liée</label>
                  <input
                    type="text"
                    value={formInvoiceRef}
                    onChange={e => {
                      const value = e.target.value;
                      setFormInvoiceRef(value);
                      if (!formCertNumber.trim()) setFormCertNumber(value.trim());
                    }}
                    placeholder="ex: 39665 / FAC-2026-0045"
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono bg-surface-container-high text-on-surface focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Montant Brut TTC (DT) *</label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.001"
                    required
                    value={formGrossAmount}
                    onChange={e => setFormGrossAmount(e.target.value)}
                    placeholder="0.000"
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono font-bold text-base text-on-surface bg-surface-container-high focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-bold text-on-surface-variant block mb-1">Taux de Retenue (RS) *</label>
                  <select
                    value={formRate}
                    onChange={e => setFormRate(parseFloat(e.target.value))}
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-bold bg-surface-container-high text-on-surface focus:outline-none"
                  >
                    <option value={0}>0% — Fournisseur exonéré (RS7_000006)</option>
                    <option value={0.5}>0.5% — IS 10 % ou déduction des 2/3 (RS7_000003)</option>
                    <option value={1}>1% — IS 20 % (RS7_000002)</option>
                    <option value={1.5}>1.5% — Taux général (RS7_000001)</option>
                    <option value={3}>3% — Honoraires versés à une société IS ou régime réel (art. 52-I-a)</option>
                    <option value={5}>5% — Loyers d’hôtels / artistes (art. 52-I-a)</option>
                    <option value={10}>10% — Honoraires, commissions, courtages, loyers (art. 52-I-a)</option>
                    <option value={15}>15% — Non-résidents / plus-values immobilières (art. 52-I-b et b bis)</option>
                  </select>
                </div>
              </div>

              {formDirection === 'FOURNISSEUR' && (
                <div className="border border-emerald-500/20 bg-emerald-500/5 rounded-xl p-3 space-y-3">
                  <div className="text-[11px] font-black uppercase tracking-wider text-emerald-300">
                    Données TEJ — obligatoires pour l’export
                  </div>

                  <div>
                    <label className="font-bold text-on-surface-variant block mb-1">Code d’opération TEJ *</label>
                    <select
                      value={formTejOperationCode}
                      onChange={e => {
                        const code = e.target.value;
                        setFormTejOperationCode(code);
                        const expectedRate = expectedTejOperationRate(code);
                        if (expectedRate !== null) setFormRate(expectedRate);
                      }}
                      className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                    >
                      <option value="">-- Choisir le code officiel --</option>
                      {TEJ_OPERATION_CODES.map(operation => (
                        <option key={operation.code} value={operation.code}>
                          {operation.code} — {operation.label}
                        </option>
                      ))}
                    </select>
                    {expectedTejOperationRate(formTejOperationCode) !== null && (
                      <p className="mt-1 text-[10px] text-emerald-300">
                        Taux TEJ imposé par ce code (acquisitions ≥ 1 000 DT TTC) : {expectedTejOperationRate(formTejOperationCode)}%
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="font-bold text-on-surface-variant block mb-1">Type d’identifiant</label>
                      <select
                        value={formIdType}
                        onChange={e => setFormIdType(e.target.value as any)}
                        className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                      >
                        <option value="MF">Matricule fiscal</option>
                        <option value="CIN">CIN</option>
                        <option value="PASSPORT">Passeport</option>
                        <option value="RESIDENCE">Carte de séjour</option>
                        <option value="OTHER">Autre identifiant fiscal</option>
                      </select>
                    </div>
                    <div>
                      <label className="font-bold text-on-surface-variant block mb-1">Catégorie</label>
                      <select
                        value={formCategory}
                        onChange={e => setFormCategory(e.target.value as 'PP' | 'PM' | '')}
                        className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                      >
                        <option value="">-- Choisir --</option>
                        <option value="PM">Personne morale (PM)</option>
                        <option value="PP">Personne physique (PP)</option>
                      </select>
                    </div>
                    <div>
                      <label className="font-bold text-on-surface-variant block mb-1">Année de facturation</label>
                      <input
                        type="number"
                        min="2000"
                        max="2100"
                        value={formFiscalYear}
                        onChange={e => setFormFiscalYear(e.target.value)}
                        className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                      />
                    </div>
                    <div className="flex flex-col justify-end gap-1 text-[11px]">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={formResident} onChange={e => setFormResident(e.target.checked)} />
                        Résident
                      </label>
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={formCnpc} onChange={e => setFormCnpc(e.target.checked)} />
                        CNPC
                      </label>
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={formPCharge} onChange={e => setFormPCharge(e.target.checked)} />
                        Prise en charge
                      </label>
                    </div>
                    {formIdType !== 'MF' && (
                      <>
                        <div>
                          <label className="font-bold text-on-surface-variant block mb-1">Date de naissance</label>
                          <DateInput
                            value={formBirthDate}
                            onChange={setFormBirthDate}
                            valueFormat="ISO"
                            className="w-full min-h-[44px]"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-on-surface-variant block mb-1">Pays (ISO)</label>
                          <input
                            type="text"
                            maxLength={3}
                            value={formCountry}
                            onChange={e => setFormCountry(e.target.value.toUpperCase())}
                            placeholder="TN"
                            className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                          />
                        </div>
                      </>
                    )}
                    <div className="col-span-2">
                      <label className="font-bold text-on-surface-variant block mb-1">Activité du bénéficiaire</label>
                      <input
                        type="text"
                        value={formActivity}
                        onChange={e => setFormActivity(e.target.value)}
                        placeholder="ex: Fournitures industrielles"
                        className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    <div>
                      <label className="font-bold text-on-surface-variant block mb-1">HT</label>
                      <input type="number" step="0.001" min="0" value={formHt} onChange={e => setFormHt(e.target.value)} placeholder="0.000" className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono bg-surface-container-high text-on-surface focus:outline-none" />
                    </div>
                    <div>
                      <label className="font-bold text-on-surface-variant block mb-1">Taux TVA %</label>
                      <input type="number" step="0.01" min="0" max="100" value={formVatRate} onChange={e => setFormVatRate(e.target.value)} placeholder="19" className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono bg-surface-container-high text-on-surface focus:outline-none" />
                    </div>
                    <div>
                      <label className="font-bold text-on-surface-variant block mb-1">TVA</label>
                      <input type="number" step="0.001" min="0" value={formVat} onChange={e => setFormVat(e.target.value)} placeholder="0.000" className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono bg-surface-container-high text-on-surface focus:outline-none" />
                    </div>
                    <div>
                      <label className="font-bold text-on-surface-variant block mb-1">TTC</label>
                      <input type="number" step="0.001" min="0" value={formTtc} onChange={e => setFormTtc(e.target.value)} placeholder="0.000" className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono bg-surface-container-high text-on-surface focus:outline-none" />
                    </div>
                  </div>
                  <p className="text-[10px] text-on-surface-variant">
                    Si HT/TVA/TTC sont vides : HT = TTC = montant brut et TVA = 0. Les montants sont
                    envoyés en millimes à TEJ.
                  </p>

                  <div className="space-y-2 border-t border-emerald-500/20 pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-black uppercase tracking-wider text-emerald-300">
                        Taxes additionnelles TEJ
                      </span>
                      <button
                        type="button"
                        onClick={() => setFormTaxes([...formTaxes, { code: '', taux: '', amount: '' }])}
                        className="min-h-[32px] px-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/20"
                      >
                        + Ajouter
                      </button>
                    </div>
                    {formTaxes.length === 0 && (
                      <p className="text-[10px] text-on-surface-variant">
                        Aucune taxe additionnelle. Ajoutez une ligne si le certificat en comporte.
                      </p>
                    )}
                    {formTaxes.map((tax, index) => (
                      <div key={index} className="grid grid-cols-12 gap-2 items-end">
                        <div className="col-span-5">
                          <label className="text-[10px] font-bold text-on-surface-variant block mb-1">Code</label>
                          <input
                            type="text"
                            value={tax.code}
                            onChange={e => {
                              const next = [...formTaxes];
                              next[index] = { ...next[index], code: e.target.value.toUpperCase() };
                              setFormTaxes(next);
                            }}
                            placeholder="ex: FODEC"
                            className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono bg-surface-container-high text-on-surface focus:outline-none"
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="text-[10px] font-bold text-on-surface-variant block mb-1">Taux %</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="100"
                            value={tax.taux}
                            onChange={e => {
                              const next = [...formTaxes];
                              next[index] = { ...next[index], taux: e.target.value };
                              setFormTaxes(next);
                            }}
                            placeholder="0"
                            className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono bg-surface-container-high text-on-surface focus:outline-none"
                          />
                        </div>
                        <div className="col-span-3">
                          <label className="text-[10px] font-bold text-on-surface-variant block mb-1">Montant (DT)</label>
                          <input
                            type="number"
                            step="0.001"
                            min="0"
                            value={tax.amount}
                            onChange={e => {
                              const next = [...formTaxes];
                              next[index] = { ...next[index], amount: e.target.value };
                              setFormTaxes(next);
                            }}
                            placeholder="0.000"
                            className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono bg-surface-container-high text-on-surface focus:outline-none"
                          />
                        </div>
                        <div className="col-span-2">
                          <button
                            type="button"
                            onClick={() => setFormTaxes(formTaxes.filter((_, i) => i !== index))}
                            className="w-full min-h-[36px] rounded-lg border border-rose-500/30 bg-rose-500/10 text-[10px] font-bold text-rose-300 hover:bg-rose-500/20"
                          >
                            Retirer
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Calculated amounts preview */}
              {parseFloat(formGrossAmount) > 0 && (
                <div className="bg-surface-container-high border border-surface-container-highest/60 rounded-xl p-3 flex justify-between items-center text-xs">
                  <div>
                    <span className="text-on-surface-variant block">Retenue calculée :</span>
                    <span className="font-mono font-black text-amber-400 text-sm">
                      {formatMoney((parseFloat(formGrossAmount) * formRate) / 100)}
                    </span>
                  </div>
                  <div>
                    <span className="text-on-surface-variant block">Net à payer :</span>
                    <span className="font-mono font-black text-emerald-400 text-sm">
                      {formatMoney((parseFloat(formTtc) || parseFloat(formGrossAmount)) - (parseFloat(formGrossAmount) * formRate) / 100)}
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label className="font-bold text-on-surface-variant block mb-1">Notes / Remarques</label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={e => setFormNotes(e.target.value)}
                  placeholder="Observations éventuelles..."
                  className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-surface-container-highest/60">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 bg-surface-container-high hover:bg-surface-container-highest font-bold rounded-xl text-xs text-on-surface border border-surface-container-highest/60 cursor-pointer transition-colors"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-4 py-2 bg-primary hover:bg-primary-hover font-bold rounded-xl text-xs text-on-primary shadow-md cursor-pointer transition-colors"
                >
                  Enregistrer Certificat
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
