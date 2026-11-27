import React, { useState, useEffect } from 'react';
import { X, Printer, Sliders, Check, RotateCcw, AlertCircle } from 'lucide-react';
import type { CommercialPaper } from '../../types/index.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { formatMoney, formatDate } from '../../utils/formatters.js';
import { NumericInput } from './NumericInput.js';
import { TUNISIAN_BANKS } from './TraitePrintModal.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

interface CheckPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  paper: CommercialPaper | null;
}

export const CheckPrintModal: React.FC<CheckPrintModalProps> = ({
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

  const [selectedBank, setSelectedBank] = useState<string>('BIAT');
  const [offsetX, setOffsetX] = useState<number>(0);
  const [offsetY, setOffsetY] = useState<number>(0);
  const [city, setCity] = useState<string>('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [layoutData, setLayoutData] = useState<any>(null);

  useEffect(() => {
    if (isOpen && paper) {
      setSaveSuccess(false);
      // Load current layout config
      fetch(`/api/commercial-paper/${paper.id}/print-layout`)
        .then(res => res.json())
        .then(data => {
          setLayoutData(data);
          if (data.offsets_mm) {
            setOffsetX(data.offsets_mm.x || 0);
            setOffsetY(data.offsets_mm.y || 0);
          }
          if (data.paper?.city) {
            setCity(data.paper.city);
          }
        })
        .catch(() => {});
    }
  }, [isOpen, paper]);

  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

  if (!isOpen || !paper) return null;

  const handleSaveCalibration = async () => {
    setSavingSettings(true);
    setSaveSuccess(false);
    try {
      await fetch('/api/settings/commercial-paper-layout', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          check_print_offset_x_mm: offsetX,
          check_print_offset_y_mm: offsetY,
          check_default_city: city
        })
      });
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      console.warn('Failed to save layout offsets:', err);
    } finally {
      setSavingSettings(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  // Physical Tunisian check slip dimensions: 175mm x 80mm
  // In screen preview, scale 1mm = 3.78px approx (or proportional CSS)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-md p-4 overflow-y-auto animate-in fade-in duration-200">
      <div ref={dialogRef} role="dialog" aria-modal="true" className="bg-surface-container rounded-2xl shadow-2xl max-w-4xl w-full p-6 space-y-4 my-auto border border-surface-container-highest/60 text-on-surface">
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-surface-container-highest/60">
          <div>
            <h2 className="text-base sm:text-lg font-headline font-bold text-on-surface flex items-center gap-2">
              <Printer className="w-5 h-5 text-primary" />
              <span>Impression et Calibrage — {paper.type === 'CHEQUE' ? 'Chèque' : 'Traite'} N° {paper.paper_number}</span>
            </h2>
            <p className="text-xs text-on-surface-variant">
              Ajustement millimétrique X/Y pour alignement précis sur le carnet physique (Format standard 175mm x 80mm).
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="text-on-surface-variant hover:text-on-surface min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Calibration Toolbar */}
        <div className="bg-surface-container-low border border-surface-container-highest/60 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-4 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="font-bold text-on-surface-variant">Banque :</span>
              <select
                value={selectedBank}
                onChange={e => {
                  const bId = e.target.value;
                  setSelectedBank(bId);
                  const b = TUNISIAN_BANKS.find(item => item.id === bId);
                  if (b) {
                    setOffsetX(b.defaultOffsetX);
                    setOffsetY(b.defaultOffsetY);
                  }
                }}
                className="px-2 py-1 bg-surface-container-lowest border border-surface-container-highest text-on-surface rounded-lg font-semibold focus:border-primary focus:outline-none"
              >
                {TUNISIAN_BANKS.map(b => (
                  <option key={b.id} value={b.id}>{b.id}</option>
                ))}
              </select>
            </div>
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
            <div className="flex items-center gap-2">
              <span className="font-bold text-on-surface-variant">Lieu d'émission :</span>
              <input
                type="text"
                value={city}
                onChange={e => setCity(e.target.value)}
                className="w-24 px-2 py-1 bg-surface-container-lowest border border-surface-container-highest text-on-surface rounded-lg font-semibold focus:border-primary focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveCalibration}
              disabled={savingSettings}
              className="px-3 py-1.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-bold rounded-lg transition-colors flex items-center gap-1.5 min-h-[36px]"
            >
              <Sliders className="w-3.5 h-3.5 text-primary" />
              <span>{savingSettings ? 'Enregistrement...' : saveSuccess ? '✓ Enregistré' : 'Sauvegarder Réglages'}</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-1.5 bg-primary hover:opacity-90 text-on-primary font-bold rounded-lg transition-colors shadow flex items-center gap-1.5 min-h-[36px]"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimer sur Chèque</span>
            </button>
          </div>
        </div>

        {/* Physical Check Mockup / Printable Container */}
        <div className="overflow-x-auto flex justify-center py-4 bg-surface-container-lowest rounded-2xl border border-surface-container-highest/60">
          <div
            id="printable-check-slip"
            className="printable-slip bg-white border-2 border-dashed border-slate-400 shadow-md relative select-none"
            style={{
              width: '175mm',
              height: '80mm',
              minWidth: '175mm',
              minHeight: '80mm',
              fontFamily: 'serif'
            }}
          >
            {/* Guide borders representing physical check background */}
            <div className="absolute top-2 left-3 text-[10px] text-slate-500 font-sans tracking-widest uppercase">
              {paper.bank_name || 'BANQUE'} — {paper.type}
            </div>

            {/* Barred Label (Non Endossable) */}
            <div
              className="absolute font-sans font-bold text-slate-800 text-[11px] tracking-widest border-y border-slate-800 px-2 py-0.5"
              style={{
                left: `${10 + offsetX}mm`,
                top: `${12 + offsetY}mm`
              }}
            >
              NON ENDOSSABLE
            </div>

            {/* Numeric Amount Box */}
            <div
              className="absolute font-mono font-black text-slate-900 text-base border-2 border-slate-800 px-3 py-1 bg-slate-50"
              style={{
                left: `${125 + offsetX}mm`,
                top: `${18 + offsetY}mm`
              }}
            >
              # {paper.amount.toFixed(3)} #
            </div>

            {/* Payee Name */}
            <div
              className="absolute font-serif text-slate-900 font-bold text-sm tracking-wide"
              style={{
                left: `${35 + offsetX}mm`,
                top: `${31 + offsetY}mm`
              }}
            >
              {paper.payee_name}
            </div>

            {/* Amount in French Words (Dinars et Millimes) */}
            <div
              className="absolute font-serif text-slate-900 font-bold text-[13px] leading-snug max-w-[130mm]"
              style={{
                left: `${25 + offsetX}mm`,
                top: `${41 + offsetY}mm`
              }}
            >
              {paper.amount_words}
            </div>

            {/* City and Date */}
            <div
              className="absolute font-serif text-slate-900 font-semibold text-xs"
              style={{
                left: `${105 + offsetX}mm`,
                top: `${58 + offsetY}mm`
              }}
            >
              A {city}, le {formatDate(paper.issue_date)}
            </div>

            {/* Drawer */}
            <div
              className="absolute font-sans text-slate-600 text-[11px] italic"
              style={{
                left: `${105 + offsetX}mm`,
                top: `${66 + offsetY}mm`
              }}
            >
              Tireur : {paper.drawer_name}
            </div>
          </div>
        </div>

        {/* Print Styles */}
        <style dangerouslySetInnerHTML={{
          __html: `
            @media print {
              body * {
                visibility: hidden;
              }
              #printable-check-slip, #printable-check-slip * {
                visibility: visible;
              }
              #printable-check-slip {
                position: fixed;
                left: 0;
                top: 0;
                margin: 0;
                border: none !important;
                box-shadow: none !important;
                background: transparent !important;
              }
            }
          `
        }} />
      </div>
    </div>
  );
};
