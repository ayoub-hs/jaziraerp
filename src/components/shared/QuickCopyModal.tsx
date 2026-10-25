import React, { useState } from 'react';
import { X, Copy, Plus, Minus, Printer, FileText, Check } from 'lucide-react';
import type { CartItem } from '../../types/index.js';
import { roundMoney, formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

interface QuickCopyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddItem: (item: CartItem) => void;
}

interface ServicePreset {
  id: string;
  name: string;
  defaultPrice: number;
  icon: string;
}

const PRESETS: ServicePreset[] = [
  { id: 'copy_bw', name: 'Photocopie N&B A4', defaultPrice: 0.100, icon: 'copy' },
  { id: 'copy_color', name: 'Photocopie Couleur A4', defaultPrice: 0.500, icon: 'copy' },
  { id: 'print_bw', name: 'Impression Doc N&B', defaultPrice: 0.150, icon: 'print' },
  { id: 'print_color', name: 'Impression Doc Couleur', defaultPrice: 0.600, icon: 'print' },
  { id: 'plastif', name: 'Plastification A4', defaultPrice: 1.000, icon: 'doc' },
  { id: 'reliure', name: 'Reliure Spirale', defaultPrice: 1.500, icon: 'doc' },
];

export const QuickCopyModal: React.FC<QuickCopyModalProps> = ({
  isOpen,
  onClose,
  onAddItem
}) => {
  useModalScanPause(isOpen);

  const [selectedPreset, setSelectedPreset] = useState<ServicePreset>(PRESETS[0]);
  const [pages, setPages] = useState<number>(1);
  const [isRectoVerso, setIsRectoVerso] = useState<boolean>(false);
  const [unitPrice, setUnitPrice] = useState<number>(PRESETS[0].defaultPrice);
  const [customName, setCustomName] = useState<string>('');

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  if (!isOpen) return null;

  const handleSelectPreset = (preset: ServicePreset) => {
    setSelectedPreset(preset);
    setUnitPrice(preset.defaultPrice);
  };

  const handleAddPages = (delta: number) => {
    setPages(prev => Math.max(1, prev + delta));
  };

  const effectivePages = isRectoVerso ? pages * 2 : pages;
  const totalPrice = roundMoney(effectivePages * unitPrice);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pages <= 0 || unitPrice < 0) return;

    const displayName = customName.trim()
      ? customName.trim()
      : `${selectedPreset.name}${isRectoVerso ? ' (Recto-Verso)' : ''}`;

    const newItem: CartItem = {
      cart_item_id: 'copy_' + Date.now(),
      name: displayName,
      unit_price: roundMoney(unitPrice),
      quantity: effectivePages,
      pack_multiplier: 1,
      is_quick_add: true
    };

    onAddItem(newItem);
    setPages(1);
    setIsRectoVerso(false);
    setCustomName('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto">
      <div className="my-auto bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="shrink-0 bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Copy className="w-5 h-5 text-indigo-400" />
            <div>
              <h2 className="text-base font-bold">Comptoir Photocopie & Impression</h2>
              <p className="text-xs text-slate-400">Calculateur rapide de tirages et services</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
            {/* Service Selection Buttons */}
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                Type de service
              </label>
              <div className="grid grid-cols-2 gap-2">
                {PRESETS.map((preset) => {
                  const isSelected = selectedPreset.id === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset)}
                      className={`min-h-[48px] p-3 rounded-xl border text-left flex items-center justify-between transition-all ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-900 font-bold ring-2 ring-indigo-500/20'
                          : 'border-slate-200 hover:border-slate-300 text-slate-700'
                      }`}
                    >
                      <div className="text-xs">
                        <div>{preset.name}</div>
                        <div className="text-[11px] text-slate-500 font-normal">
                          {formatMoney(preset.defaultPrice)} / page
                        </div>
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-indigo-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Recto / Verso Toggle */}
            <div
              onClick={() => setIsRectoVerso(!isRectoVerso)}
              className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200 cursor-pointer select-none hover:bg-slate-100/70 transition-colors"
            >
              <div>
                <div className="text-sm font-bold text-slate-800">Impression Recto-Verso</div>
                <div className="text-xs text-slate-500">Double automatiquement le nombre de pages</div>
              </div>
              <button
                type="button"
                aria-label="Impression Recto-Verso"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsRectoVerso(!isRectoVerso);
                }}
                className={`min-w-[52px] h-8 flex items-center rounded-full p-1 transition-colors ${
                  isRectoVerso ? 'bg-indigo-600 justify-end' : 'bg-slate-300 justify-start'
                }`}
              >
                <div className="w-6 h-6 bg-white rounded-full shadow-md" />
              </button>
            </div>

            {/* Page Count Counter */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Nombre de feuilles / pages
                </label>
                {isRectoVerso && (
                  <span className="text-xs font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md">
                    Total: {effectivePages} pages facturées
                  </span>
                )}
              </div>

              {/* Counter Input & Steppers */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleAddPages(-1)}
                  className="min-w-[48px] min-h-[48px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl flex items-center justify-center font-bold text-lg active:scale-95 transition-transform"
                >
                  <Minus className="w-5 h-5" />
                </button>

                <input
                  type="number"
                  min="1"
                  value={pages}
                  onChange={(e) => setPages(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="flex-1 min-h-[48px] text-center text-2xl font-black text-slate-800 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                />

                <button
                  type="button"
                  onClick={() => handleAddPages(1)}
                  className="min-w-[48px] min-h-[48px] bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl flex items-center justify-center font-bold text-lg active:scale-95 transition-transform"
                >
                  <Plus className="w-5 h-5" />
                </button>
              </div>

              {/* Quick Preset Buttons */}
              <div className="grid grid-cols-6 gap-1.5 mt-2.5">
                {[5, 10, 20, 50, 100, 200].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setPages(val)}
                    className="min-h-[44px] text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg active:bg-slate-300 transition-colors"
                  >
                    +{val}
                  </button>
                ))}
              </div>
            </div>

            {/* Unit Price Adjustment */}
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Prix unitaire (DT)
                </label>
                <input
                  type="number"
                  step="0.005"
                  min="0"
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(parseFloat(e.target.value) || 0)}
                  className="w-full min-h-[44px] text-sm font-semibold px-3 border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  Total à facturer
                </label>
                <div className="min-h-[44px] px-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-end text-lg font-black text-emerald-700">
                  {formatMoney(totalPrice)}
                </div>
              </div>
            </div>
          </div>

          {/* Footer Submit Button */}
          <div className="shrink-0 p-4 bg-slate-50 border-t border-slate-200 flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[48px] px-4 py-2 border border-slate-300 text-slate-700 font-bold rounded-xl hover:bg-slate-100 transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-2 min-h-[48px] px-6 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-lg shadow-indigo-600/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
            >
              <Copy className="w-5 h-5" />
              <span>Ajouter au Ticket ({formatMoney(totalPrice)})</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
