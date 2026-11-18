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
  DollarSign
} from 'lucide-react';
import type { WithholdingCertificate, Customer, Supplier } from '../../types/index.js';
import { formatMoney, formatDate } from '../../utils/formatters.js';
import { DateInput } from '../shared/DateInput.js';
import { useRequestKey } from '../../hooks/useRequestKey.js';
import { TEJ_OPERATION_CODES } from '../../../shared/tejOperations.js';

interface WithholdingViewProps {
  customers: Customer[];
  suppliers?: Supplier[];
  onRefreshData?: () => void;
}

export const WithholdingView: React.FC<WithholdingViewProps> = ({
  customers,
  suppliers = [],
  onRefreshData
}) => {
  const [certificates, setCertificates] = useState<WithholdingCertificate[]>([]);
  const { keyFor, clear: clearRequestKey } = useRequestKey();
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedDirection, setSelectedDirection] = useState<'ALL' | 'CLIENT' | 'FOURNISSEUR'>('ALL');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [exportMonth, setExportMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [actionFeedback, setActionFeedback] = useState<{ message: string; isError?: boolean } | null>(null);

  // Print view state
  const [printCert, setPrintCert] = useState<WithholdingCertificate | null>(null);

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
  const [formRate, setFormRate] = useState<number>(1.5);
  const [formNotes, setFormNotes] = useState('');
  const [formTejOperationCode, setFormTejOperationCode] = useState('');
  const [formIdType, setFormIdType] = useState<'MF' | 'CIN' | 'PASSPORT' | 'RESIDENCE' | 'OTHER'>('MF');
  const [formCategory, setFormCategory] = useState<'PP' | 'PM' | ''>('PM');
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
    setFormRate(1.5);
    setFormNotes('');
    setFormTejOperationCode('');
    setFormIdType('MF');
    setFormCategory('PM');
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
    setIsCreateModalOpen(true);
  };

  const handlePartySelect = (id: string) => {
    setFormPartyId(id);
    if (formDirection === 'CLIENT') {
      const c = customers.find(x => x.id === id);
      if (c) {
        setFormPartyName(c.name);
        setFormMatricule(c.matricule_fiscal || '');
        setFormAddress(c.address || '');
        setFormEmail(c.email || '');
        setFormPhone(c.phone || '');
      }
    } else {
      const s = suppliers.find(x => x.id === id);
      if (s) {
        setFormPartyName(s.name);
        setFormMatricule(s.matricule_fiscal || '');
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
          party_tax_id: formMatricule.trim() || null,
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
                ttc_amount: formTtc.trim() === '' ? undefined : Number(formTtc)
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
      loadCertificates();
      onRefreshData?.();
    } catch (err: any) {
      showFeedback(err.message, true);
    }
  };

  const handleExportXML = () => {
    const [year, month] = exportMonth.split('-');
    const link = document.createElement('a');
    link.href = `/api/withholding/export/tej-xml?year=${year}&month=${Number(month)}`;
    link.download = `TEJ-${year}-${String(month).padStart(2, '0')}.xml`;
    document.body.appendChild(link);
    link.click();
    link.remove();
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
          <div className="flex items-center bg-surface-container border border-surface-container-highest/60 rounded-xl px-2.5 py-1 text-xs shadow-xs">
            <span className="text-on-surface-variant font-semibold mr-1.5">Mois TEJ:</span>
            <input
              type="month"
              value={exportMonth}
              onChange={e => setExportMonth(e.target.value)}
              className="text-xs font-bold text-on-surface bg-transparent outline-none"
            />
          </div>
          <button
            type="button"
            onClick={handleExportXML}
            className="flex items-center gap-1.5 px-3 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold transition-all shadow-xs min-h-[44px]"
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
            {formatMoney(totalGross)} DT
          </span>
          <span className="text-pos-badge text-on-surface-variant mt-1 block">{filtered.length} certificat(s)</span>
        </div>
        <div className="bg-surface-container border border-amber-500/20 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-amber-400 uppercase tracking-wider block">Total Retenue à la Source</span>
          <span className="text-xl sm:text-2xl font-black text-amber-400 font-mono mt-1 block">
            {formatMoney(totalWithheld)} DT
          </span>
          <span className="text-pos-badge text-amber-300 font-semibold mt-1 block">À déclarer via TEJ</span>
        </div>
        <div className="bg-surface-container border border-emerald-500/20 rounded-2xl p-4 shadow-xs">
          <span className="text-xs font-bold text-emerald-400 uppercase tracking-wider block">Total Net Payé</span>
          <span className="text-xl sm:text-2xl font-black text-emerald-400 font-mono mt-1 block">
            {formatMoney(totalNet)} DT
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
                  </td>
                  <td className="p-3 text-on-surface-variant whitespace-nowrap">{formatDate(cert.operation_date)}</td>
                  <td className="p-3">
                    <div className="font-bold text-on-surface">{cert.party_name}</div>
                    <div className="text-pos-badge text-on-surface-variant font-mono">
                      {cert.party_tax_id || 'Sans MF'} [{cert.party_type === 'CUSTOMER' ? 'Client' : 'Fournisseur'}]
                    </div>
                  </td>
                  <td className="p-3 font-mono text-on-surface-variant">{cert.invoice_reference || '—'}</td>
                  <td className="p-3 font-mono font-bold text-on-surface text-right">{formatMoney(cert.gross_amount)} DT</td>
                  <td className="p-3 text-center">
                    <span className="px-2 py-0.5 rounded-full font-bold bg-amber-500/20 text-amber-300 text-pos-badge border border-amber-500/30">
                      {cert.rate_percent}%
                    </span>
                  </td>
                  <td className="p-3 font-mono font-black text-amber-400 text-right">{formatMoney(cert.withheld_amount)} DT</td>
                  <td className="p-3 font-mono font-bold text-emerald-400 text-right">{formatMoney(cert.net_amount)} DT</td>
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
                      <button
                        type="button"
                        onClick={() => handleSendEmail(cert)}
                        className="p-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 rounded-lg transition-colors min-w-[36px] min-h-[36px] flex items-center justify-center"
                        title="Envoyer le certificat par email au tiers"
                      >
                        <Mail className="w-3.5 h-3.5" />
                      </button>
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
          <div className="bg-surface-container rounded-2xl shadow-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto border border-surface-container-highest/60 text-on-surface">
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
                  <div><strong>Société :</strong> Al Jazira SHSP</div>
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

      {/* Create Certificate Modal */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-surface-container rounded-2xl shadow-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto border border-surface-container-highest/60 text-on-surface">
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
                  <label className="font-bold text-on-surface-variant block mb-1">N° Certificat (Optionnel)</label>
                  <input
                    type="text"
                    value={formCertNumber}
                    onChange={e => setFormCertNumber(e.target.value)}
                    placeholder="Auto-généré si vide"
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                  />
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
                    onChange={e => setFormMatricule(e.target.value)}
                    placeholder="ex: 1234567A"
                    className="w-full p-2 border border-surface-container-highest/60 rounded-xl font-mono bg-surface-container-high text-on-surface focus:outline-none"
                  />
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
                    onChange={e => setFormInvoiceRef(e.target.value)}
                    placeholder="ex: FAC-2026-0045"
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
                    <option value={1.5}>1.5% — Marchandises & Fournitures &gt;= 1000 DT</option>
                    <option value={5.0}>5.0% — Honoraires & Commissions (Non soumis TVA)</option>
                    <option value={10.0}>10.0% — Loyers commerciaux & résidents</option>
                    <option value={15.0}>15.0% — Honoraires professions libérales</option>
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
                      onChange={e => setFormTejOperationCode(e.target.value)}
                      className="w-full p-2 border border-surface-container-highest/60 rounded-xl bg-surface-container-high text-on-surface focus:outline-none"
                    >
                      <option value="">-- Choisir le code officiel --</option>
                      {TEJ_OPERATION_CODES.map(operation => (
                        <option key={operation.code} value={operation.code}>
                          {operation.code} — {operation.label}
                        </option>
                      ))}
                    </select>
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
                </div>
              )}

              {/* Calculated amounts preview */}
              {parseFloat(formGrossAmount) > 0 && (
                <div className="bg-surface-container-high border border-surface-container-highest/60 rounded-xl p-3 flex justify-between items-center text-xs">
                  <div>
                    <span className="text-on-surface-variant block">Retenue calculée :</span>
                    <span className="font-mono font-black text-amber-400 text-sm">
                      {formatMoney((parseFloat(formGrossAmount) * formRate) / 100)} DT
                    </span>
                  </div>
                  <div>
                    <span className="text-on-surface-variant block">Net à payer :</span>
                    <span className="font-mono font-black text-emerald-400 text-sm">
                      {formatMoney((parseFloat(formTtc) || parseFloat(formGrossAmount)) - (parseFloat(formGrossAmount) * formRate) / 100)} DT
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
                  className="min-h-[44px] px-4 py-2 bg-primary hover:bg-primary-hover font-bold rounded-xl text-xs text-slate-950 shadow-md cursor-pointer transition-colors"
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
