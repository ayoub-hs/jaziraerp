import React, { useState, useEffect } from 'react';
import { X, Printer, Sliders, Check, RotateCcw, AlertCircle, FileText, Landmark } from 'lucide-react';
import type { CommercialPaper } from '../../types/index.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { formatMoney, formatDate } from '../../utils/formatters.js';
import { NumericInput } from './NumericInput.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

export const TUNISIAN_BANKS = [
  { id: 'BIAT', name: 'BIAT (Banque Internationale Arabe de Tunisie)', defaultOffsetX: 0, defaultOffsetY: 0 },
  { id: 'STB', name: 'STB (Société Tunisienne de Banque)', defaultOffsetX: 2, defaultOffsetY: -1 },
  { id: 'UIB', name: 'UIB (Union Internationale de Banques)', defaultOffsetX: -1, defaultOffsetY: 1 },
  { id: 'AMEN', name: 'Amen Bank', defaultOffsetX: 0, defaultOffsetY: 0 },
  { id: 'ZITOUNA', name: 'Banque Zitouna', defaultOffsetX: 1, defaultOffsetY: 0 },
  { id: 'BARAKA', name: 'Al Baraka Bank', defaultOffsetX: 0, defaultOffsetY: 1 },
  { id: 'WAFA', name: 'Attijari Bank (Wafa)', defaultOffsetX: -1, defaultOffsetY: 0 },
  { id: 'BNA', name: 'BNA (Banque Nationale Agricole)', defaultOffsetX: 1, defaultOffsetY: -2 },
  { id: 'BH', name: 'BH Bank (Banque de l\'Habitat)', defaultOffsetX: 0, defaultOffsetY: -1 }
];

interface TraitePrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  paper: CommercialPaper | null;
}

export const TraitePrintModal: React.FC<TraitePrintModalProps> = ({
  isOpen,
  onClose,
  paper
}) => {
  useModalScanPause(isOpen);
  useBackButton(() => {
    if (isOpen) {
      onClose();
      return true;
    }
    return false;
  }, isOpen);

  const [printMode, setPrintMode] = useState<'SLIP' | 'FULL_SHEET'>('FULL_SHEET');
  const [selectedBank, setSelectedBank] = useState<string>('BIAT');
  const [offsetX, setOffsetX] = useState<number>(0);
  const [offsetY, setOffsetY] = useState<number>(0);
  const [city, setCity] = useState<string>('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  useEffect(() => {
    if (isOpen && paper) {
      setSaveSuccess(false);
      if (paper.bank_name) {
        const matching = TUNISIAN_BANKS.find(b =>
          b.id.toLowerCase() === paper.bank_name.toLowerCase() ||
          paper.bank_name.toLowerCase().includes(b.id.toLowerCase())
        );
        if (matching) {
          setSelectedBank(matching.id);
          setOffsetX(matching.defaultOffsetX);
          setOffsetY(matching.defaultOffsetY);
        }
      }
    }
  }, [isOpen, paper]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen || !paper) return null;

  const handleBankChange = (bankId: string) => {
    setSelectedBank(bankId);
    const b = TUNISIAN_BANKS.find(item => item.id === bankId);
    if (b) {
      setOffsetX(b.defaultOffsetX);
      setOffsetY(b.defaultOffsetY);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200 print:p-0 print:bg-white print:static print:overflow-visible">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container rounded-2xl shadow-2xl max-w-4xl w-full p-4 sm:p-6 space-y-4 my-auto border border-surface-container-highest/60 text-on-surface print:border-none print:shadow-none print:w-auto print:max-w-none print:p-0 print:m-0 print:bg-white">
        
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-surface-container-highest/60 print:hidden">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center">
              <Landmark className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-headline font-bold text-on-surface">
                Impression Traite / Lettre de Change N° {paper.paper_number}
              </h2>
              <p className="text-xs text-on-surface-variant">
                Conforme aux normes du Code de Commerce Tunisien (BCT). Impression sur carnet pré-imprimé ou document complet.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="text-on-surface-variant hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Selector & Calibration Toolbar */}
        <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 space-y-3 text-xs print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Mode Toggle */}
            <div className="flex items-center gap-1 bg-surface-container-lowest p-1 rounded-xl border border-surface-container-highest/40">
              <button
                type="button"
                onClick={() => setPrintMode('FULL_SHEET')}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                  printMode === 'FULL_SHEET'
                    ? 'bg-primary text-on-primary shadow-sm'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Document Complet (Format Officiel A4/A5)
              </button>
              <button
                type="button"
                onClick={() => setPrintMode('SLIP')}
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors ${
                  printMode === 'SLIP'
                    ? 'bg-primary text-on-primary shadow-sm'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                Carnet Pré-imprimé (Calibrage Slip)
              </button>
            </div>

            {/* Print action button */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="px-4 py-2 bg-primary hover:bg-primary/90 text-on-primary font-bold rounded-xl transition-all shadow-md flex items-center gap-2 min-h-[40px] text-xs sm:text-sm active:scale-95"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimer la Traite</span>
              </button>
            </div>
          </div>

          {/* Bank & Calibration options */}
          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-surface-container-highest/40">
            <div className="flex items-center gap-2">
              <span className="font-bold text-on-surface-variant">Banque :</span>
              <select
                value={selectedBank}
                onChange={e => handleBankChange(e.target.value)}
                className="px-2.5 py-1.5 bg-surface-container-lowest border border-surface-container-highest text-on-surface rounded-lg font-semibold focus:border-primary focus:outline-none"
              >
                {TUNISIAN_BANKS.map(b => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="font-bold text-on-surface-variant">Lieu :</span>
              <input
                type="text"
                value={city}
                onChange={e => setCity(e.target.value)}
                className="w-24 px-2 py-1 bg-surface-container-lowest border border-surface-container-highest text-on-surface rounded-lg font-semibold focus:border-primary focus:outline-none"
              />
            </div>

            {printMode === 'SLIP' && (
              <>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-on-surface-variant">Décalage X (mm) :</span>
                  <NumericInput
                    step="0.5"
                    value={offsetX}
                    onValueChange={setOffsetX}
                    className="w-16 px-2 py-1 bg-surface-container-lowest border border-surface-container-highest text-on-surface rounded-lg text-center font-mono font-bold focus:border-primary focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-on-surface-variant">Décalage Y (mm) :</span>
                  <NumericInput
                    step="0.5"
                    value={offsetY}
                    onValueChange={setOffsetY}
                    className="w-16 px-2 py-1 bg-surface-container-lowest border border-surface-container-highest text-on-surface rounded-lg text-center font-mono font-bold focus:border-primary focus:outline-none"
                  />
                </div>
              </>
            )}
          </div>
        </div>

        {/* Printable View Container */}
        <div className="overflow-x-auto flex justify-center py-4 bg-surface-container-lowest rounded-2xl border border-surface-container-highest/60 print:p-0 print:border-none print:bg-white print:overflow-visible">
          
          {/* MODE 1: Full Official Sheet (A5 / A4 standard) */}
          {printMode === 'FULL_SHEET' && (
            <div
              id="printable-traite-document"
              className="printable-document bg-white text-black p-6 border-2 border-black rounded shadow-lg select-none print:shadow-none print:border-2 print:border-black print:p-6"
              style={{
                width: '210mm',
                minHeight: '105mm',
                fontFamily: 'serif'
              }}
            >
              {/* Header: Title and Bank */}
              <div className="flex justify-between items-start border-b-2 border-black pb-3 mb-4">
                <div>
                  <h1 className="text-xl font-bold tracking-widest uppercase">LETTRE DE CHANGE</h1>
                  <span className="text-xs font-mono font-bold tracking-wider text-black/80">
                    N° {paper.paper_number}
                  </span>
                </div>
                <div className="text-right">
                  <div className="border-2 border-black px-4 py-1.5 font-mono text-base font-black bg-slate-50">
                    # {paper.amount.toFixed(3)} DT #
                  </div>
                  <span className="text-[10px] uppercase tracking-wider text-black/70 block mt-1">
                    {selectedBank} {paper.agency ? `• ${paper.agency}` : ''}
                  </span>
                </div>
              </div>

              {/* Body: Issue date, Due date, French amount */}
              <div className="space-y-3 text-sm">
                <div className="flex justify-between items-center text-xs">
                  <div>
                    <span className="font-sans font-semibold text-black/70">Créée à : </span>
                    <strong className="text-black">{city}</strong>
                    <span className="font-sans font-semibold text-black/70 ml-4">Le : </span>
                    <strong className="text-black">{formatDate(paper.issue_date)}</strong>
                  </div>
                  <div>
                    <span className="font-sans font-semibold text-black/70">Échéance au : </span>
                    <strong className="text-black border-b-2 border-black pb-0.5 px-2 font-mono">
                      {paper.due_date ? formatDate(paper.due_date) : 'À VUE'}
                    </strong>
                  </div>
                </div>

                <div className="border border-black p-3 bg-slate-50/50 rounded-sm">
                  <span className="text-xs font-sans uppercase font-bold text-black/70 block mb-1">
                    Contre cette Lettre de Change stipulée sans frais, veuillez payer :
                  </span>
                  <div className="font-serif font-bold text-sm tracking-wide leading-relaxed italic text-black">
                    « {paper.amount_words} »
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 pt-1">
                  <div>
                    <span className="text-xs font-sans font-bold text-black/70 block">À l'Ordre de (Bénéficiaire) :</span>
                    <strong className="text-sm block mt-0.5">{paper.payee_name}</strong>
                  </div>
                  <div>
                    <span className="text-xs font-sans font-bold text-black/70 block">Domiciliation de Paiement :</span>
                    <span className="text-xs block mt-0.5 font-mono">{selectedBank} {paper.agency || ''}</span>
                  </div>
                </div>
              </div>

              {/* Signatures / Tiré & Tireur Box */}
              <div className="grid grid-cols-3 gap-3 border-t-2 border-black mt-6 pt-3 text-xs">
                {/* Acceptation du Tiré */}
                <div className="border-r border-black/40 pr-2">
                  <span className="font-sans font-bold uppercase tracking-wider text-[10px] block text-black/80">
                    Acceptation ou Aval
                  </span>
                  <div className="text-[10px] text-black/60 italic mt-0.5">« Bon pour Acceptation »</div>
                  <div className="h-16 flex items-end">
                    <span className="text-[9px] text-black/50">Date & Signature du Tiré</span>
                  </div>
                </div>

                {/* Nom et Adresse du Tiré (Payeur) */}
                <div className="border-r border-black/40 pr-2">
                  <span className="font-sans font-bold uppercase tracking-wider text-[10px] block text-black/80">
                    Tiré (Payeur)
                  </span>
                  <strong className="text-xs block mt-1">{paper.drawer_name}</strong>
                  <div className="text-[10px] text-black/60 mt-0.5">Client Débiteur</div>
                </div>

                {/* Nom et Signature du Tireur (Émetteur) */}
                <div>
                  <span className="font-sans font-bold uppercase tracking-wider text-[10px] block text-black/80">
                    Tireur (Émetteur)
                  </span>
                  <strong className="text-xs block mt-1">{paper.payee_name}</strong>
                  <div className="h-16 flex items-end">
                    <span className="text-[9px] text-black/50">Signature et Cachet</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* MODE 2: Slip Mockup for Pre-printed Bank Booklets (175mm x 80mm or 210mm x 100mm) */}
          {printMode === 'SLIP' && (
            <div
              id="printable-traite-slip"
              className="printable-slip bg-white border-2 border-dashed border-slate-400 shadow-md relative select-none print:shadow-none print:border-none"
              style={{
                width: '210mm',
                height: '95mm',
                minWidth: '210mm',
                minHeight: '95mm',
                fontFamily: 'serif'
              }}
            >
              {/* Numeric Amount Box */}
              <div
                className="absolute font-mono font-black text-slate-900 text-base border-2 border-slate-800 px-3 py-1 bg-slate-50"
                style={{
                  left: `${150 + offsetX}mm`,
                  top: `${12 + offsetY}mm`
                }}
              >
                # {paper.amount.toFixed(3)} #
              </div>

              {/* Échéance */}
              <div
                className="absolute font-mono font-bold text-slate-900 text-sm"
                style={{
                  left: `${145 + offsetX}mm`,
                  top: `${26 + offsetY}mm`
                }}
              >
                {paper.due_date ? formatDate(paper.due_date) : 'À VUE'}
              </div>

              {/* Payee Name */}
              <div
                className="absolute font-serif text-slate-900 font-bold text-sm tracking-wide"
                style={{
                  left: `${35 + offsetX}mm`,
                  top: `${36 + offsetY}mm`
                }}
              >
                {paper.payee_name}
              </div>

              {/* Amount in French Words */}
              <div
                className="absolute font-serif text-slate-900 font-bold text-[12px] leading-snug max-w-[155mm]"
                style={{
                  left: `${25 + offsetX}mm`,
                  top: `${46 + offsetY}mm`
                }}
              >
                {paper.amount_words}
              </div>

              {/* Tiré Name & Details */}
              <div
                className="absolute font-sans font-semibold text-slate-900 text-xs"
                style={{
                  left: `${30 + offsetX}mm`,
                  top: `${65 + offsetY}mm`
                }}
              >
                {paper.drawer_name}
              </div>

              {/* City and Date */}
              <div
                className="absolute font-serif text-slate-900 font-semibold text-xs"
                style={{
                  left: `${135 + offsetX}mm`,
                  top: `${72 + offsetY}mm`
                }}
              >
                À {city}, le {formatDate(paper.issue_date)}
              </div>
            </div>
          )}
        </div>

        {/* Global Print CSS Isolation */}
        <style dangerouslySetInnerHTML={{
          __html: `
            @media print {
              body * {
                visibility: hidden;
              }
              #printable-traite-document, #printable-traite-document *,
              #printable-traite-slip, #printable-traite-slip * {
                visibility: visible;
              }
              #printable-traite-document, #printable-traite-slip {
                position: fixed;
                left: 0;
                top: 0;
                margin: 0;
                border: 2px solid black !important;
                box-shadow: none !important;
                background: white !important;
                color: black !important;
              }
            }
          `
        }} />
      </div>
    </div>
  );
};
