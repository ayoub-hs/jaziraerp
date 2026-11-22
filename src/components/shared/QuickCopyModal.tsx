import React, { useState, useEffect } from 'react';
import { X, Copy, Plus, Minus, Printer, FileText, Check } from 'lucide-react';
import type { CartItem } from '../../types/index.js';
import { roundMoney, formatMoney } from '../../utils/formatters.js';
import { useBackButton } from '../../utils/backButton.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';
import { NumericInput } from './NumericInput.js';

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

  const [presets, setPresets] = useState<ServicePreset[]>(PRESETS);
  const [selectedPreset, setSelectedPreset] = useState<ServicePreset>(PRESETS[0]);
  const [pages, setPages] = useState<number>(1);
  const [isRectoVerso, setIsRectoVerso] = useState<boolean>(false);
  const [unitPrice, setUnitPrice] = useState<number>(PRESETS[0].defaultPrice);
  const [customName, setCustomName] = useState<string>('');
  const [isSavingDefault, setIsSavingDefault] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    fetch('/api/settings')
      .then(res => res.json())
      .then((data: any) => {
        if (!data) return;
        setPresets(prev => prev.map(p => {
          const key = `service_price_${p.id}`;
          const val = parseFloat(data[key]);
          return !isNaN(val) && val >= 0 ? { ...p, defaultPrice: val } : p;
        }));
      })
      .catch(() => {});
  }, [isOpen]);

  useBackButton(() => {
    onClose();
    return true;
  }, isOpen);

  if (!isOpen) return null;

  const handleSelectPreset = (preset: ServicePreset) => {
    setSelectedPreset(preset);
    setUnitPrice(preset.defaultPrice);
  };

  const handleSaveDefaultPrice = async () => {
    try {
      const key = `service_price_${selectedPreset.id}`;
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: unitPrice.toFixed(3) })
      });
      setPresets(prev => prev.map(p => p.id === selectedPreset.id ? { ...p, defaultPrice: unitPrice } : p));
      setSelectedPreset(prev => ({ ...prev, defaultPrice: unitPrice }));
      setIsSavingDefault(true);
      setTimeout(() => setIsSavingDefault(false), 2000);
    } catch {}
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
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-background/80 backdrop-blur-md p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
      <div className="my-auto bg-surface-container rounded-2xl shadow-2xl max-w-lg w-full max-h-[calc(100dvh-1rem)] flex flex-col overflow-hidden border border-surface-container-highest/60 text-on-surface">
        {/* Header */}
        <div className="shrink-0 bg-surface-container-low text-on-surface px-5 py-4 flex items-center justify-between border-b border-surface-container-highest/60">
          <div className="flex items-center gap-2">
            <Copy className="w-5 h-5 text-secondary" />
            <div>
              <h2 className="text-base font-headline font-bold text-on-surface">Comptoir Photocopie & Impression</h2>
              <p className="text-xs text-on-surface-variant">Calculateur rapide de tirages et services</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface hover:text-on-surface rounded-xl hover:bg-surface-container-high transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
            {/* Service Selection Buttons */}
            <div>
              <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-2">
                Type de service
              </label>
              <div className="grid grid-cols-2 gap-2">
                {presets.map((preset) => {
                  const isSelected = selectedPreset.id === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset)}
                      className={`min-h-[48px] p-3 rounded-xl border text-left flex items-center justify-between transition-all ${
                        isSelected
                          ? 'border-secondary bg-secondary/15 text-on-surface font-bold ring-2 ring-secondary/30'
                          : 'border-surface-container-highest bg-surface-container-high/40 hover:bg-surface-container-high text-on-surface'
                      }`}
                    >
                      <div className="text-xs">
                        <div className="font-bold">{preset.name}</div>
                        <div className="text-[11px] text-on-surface-variant font-normal">
                          {formatMoney(preset.defaultPrice)} / page
                        </div>
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-secondary shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Recto / Verso Toggle */}
            <div
              onClick={() => setIsRectoVerso(!isRectoVerso)}
              className="flex items-center justify-between p-3 bg-surface-container-low rounded-xl border border-surface-container-highest/60 cursor-pointer select-none hover:bg-surface-container-high/40 transition-colors"
            >
              <div>
                <div className="text-sm font-bold text-on-surface">Impression Recto-Verso</div>
                <div className="text-xs text-on-surface-variant">Double automatiquement le nombre de pages</div>
              </div>
              <button
                type="button"
                aria-label="Impression Recto-Verso"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsRectoVerso(!isRectoVerso);
                }}
                className={`min-w-[52px] h-8 flex items-center rounded-full p-1 transition-colors ${
                  isRectoVerso ? 'bg-secondary justify-end' : 'bg-surface-container-highest justify-start'
                }`}
              >
                <div className="w-6 h-6 bg-surface-container-lowest rounded-full shadow-md" />
              </button>
            </div>

            {/* Page Count Counter */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold text-on-surface-variant uppercase tracking-wider">
                  Nombre de feuilles / pages
                </label>
                {isRectoVerso && (
                  <span className="text-xs font-semibold text-secondary bg-secondary/15 border border-secondary/30 px-2 py-0.5 rounded-md">
                    Total: {effectivePages} pages facturées
                  </span>
                )}
              </div>

              {/* Counter Input & Steppers */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleAddPages(-1)}
                  className="min-w-[48px] min-h-[48px] bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest rounded-xl flex items-center justify-center font-bold text-lg active:scale-95 transition-transform"
                >
                  <Minus className="w-5 h-5" />
                </button>

                <NumericInput
                  min={1}
                  emptyValue={1}
                  step="1"
                  value={pages}
                  onValueChange={n => setPages(Math.floor(n))}
                  className="flex-1 min-h-[48px] text-center text-2xl font-black text-on-surface bg-surface-container-high border border-surface-container-highest rounded-xl focus:ring-1 focus:ring-secondary focus:border-secondary focus:outline-none font-mono"
                />

                <button
                  type="button"
                  onClick={() => handleAddPages(1)}
                  className="min-w-[48px] min-h-[48px] bg-secondary/15 hover:bg-secondary/25 text-secondary border border-secondary/30 rounded-xl flex items-center justify-center font-bold text-lg active:scale-95 transition-transform"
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
                    className="min-h-[44px] text-xs font-bold bg-surface-container-high hover:bg-surface-bright text-on-surface border border-surface-container-highest rounded-lg active:bg-surface-container-highest transition-colors font-mono"
                  >
                    +{val}
                  </button>
                ))}
              </div>
            </div>

            {/* Unit Price Adjustment */}
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider">
                    Prix unitaire (DT)
                  </label>
                  <button
                    type="button"
                    onClick={handleSaveDefaultPrice}
                    className="text-[10px] font-semibold text-secondary hover:underline cursor-pointer"
                    title="Enregistrer ce prix comme nouveau tarif par défaut pour ce service"
                  >
                    {isSavingDefault ? 'Enregistré !' : 'Définir par défaut'}
                  </button>
                </div>
                <NumericInput
                  step="0.005"
                  min={0}
                  value={unitPrice}
                  onValueChange={setUnitPrice}
                  className="w-full min-h-[44px] text-sm font-semibold px-3 bg-surface-container-high border border-surface-container-highest text-on-surface rounded-xl focus:ring-1 focus:ring-secondary focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1">
                  Total à facturer
                </label>
                <div className="min-h-[44px] px-3 bg-primary/10 border border-primary/20 rounded-xl flex items-center justify-end text-lg font-black text-primary font-mono">
                  {formatMoney(totalPrice)}
                </div>
              </div>
            </div>
          </div>

          {/* Footer Submit Button */}
          <div className="shrink-0 p-4 bg-surface-container-low border-t border-surface-container-highest/60 flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[48px] px-4 py-2 border border-surface-container-highest/60 bg-surface-container-high hover:bg-surface-bright text-on-surface font-bold rounded-xl transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-2 min-h-[48px] px-6 py-2 bg-primary hover:bg-primary/90 text-on-primary font-headline font-bold rounded-xl shadow-[0_0_20px_rgba(78,222,163,0.25)] active:scale-[0.98] transition-all flex items-center justify-center gap-2"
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
