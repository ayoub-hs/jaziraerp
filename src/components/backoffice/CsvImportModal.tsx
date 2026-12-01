import React, { useState } from 'react';
import { Upload, X, CheckCircle2, AlertCircle } from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { useModalScanPause } from '../../hooks/useModalScanPause.js';

type ImportKind = 'articles' | 'customers' | 'suppliers';

interface CsvImportModalProps {
  isOpen: boolean;
  kind?: ImportKind;
  onClose: () => void;
  onImported: () => void;
}

const IMPORT_CONFIG: Record<ImportKind, {
  title: string;
  endpoint: string;
  description: string;
  required: string;
  optional: string;
  template: string;
}> = {
  articles: {
    title: 'Importer des articles (CSV)',
    endpoint: '/api/import/articles',
    description: 'Une ligne = un article simple ou un service. Les produits variables se créent manuellement.',
    required: 'name, sku_code',
    optional: 'item_type, stock_role, barcode, category, base_uom, retail_price, wholesale_price, cost_reference, stock_quantity, stock_origin, is_sellable, track_stock',
    template: [
      'name,item_type,sku_code,barcode,category,base_uom,retail_price,wholesale_price,cost_reference,stock_quantity,stock_origin,is_sellable,track_stock',
      'Savon 1L,SIMPLE,SKU-SAVON-1,619000000001,Détergents,pc,2.500,2.000,1.500,20,INVOICE,1,1'
    ].join('\n')
  },
  customers: {
    title: 'Importer des clients (CSV)',
    endpoint: '/api/import/customers',
    description: 'Une ligne = un client. Le type par défaut est RETAIL.',
    required: 'name',
    optional: 'type, phone, address, city, postal_code, country, matricule_fiscal, email, wallet_balance, credit_limit, reseller_discount_percent',
    template: [
      'name,type,phone,address,city,postal_code,country,wallet_balance,credit_limit',
      'Client A,WHOLESALE,98111000,Tunis,Tunis,1000,TN,0,500'
    ].join('\n')
  },
  suppliers: {
    title: 'Importer des fournisseurs (CSV)',
    endpoint: '/api/import/suppliers',
    description: 'Une ligne = un fournisseur.',
    required: 'name',
    optional: 'phone, address, matricule_fiscal, email',
    template: [
      'name,phone,address,matricule_fiscal,email',
      'Fournisseur A,71111000,Tunis,1234567R,a@example.com'
    ].join('\n')
  }
};

interface ImportResult {
  valid: boolean;
  created: number;
  would_create?: number;
  errors: Array<{ row: number; error: string }>;
}

export const CsvImportModal: React.FC<CsvImportModalProps> = ({ isOpen, kind = 'articles', onClose, onImported }) => {
  const config = IMPORT_CONFIG[kind];
  useModalScanPause(isOpen);
  const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);
  const [csv, setCsv] = useState('');
  const [dryRun, setDryRun] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  if (!isOpen) return null;

  const runImport = async (dry: boolean) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(config.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv, dry_run: dry })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (Array.isArray(data.errors) && data.errors.length > 0) {
          setResult({ valid: false, created: 0, errors: data.errors });
        } else {
          setError(data.error || 'Import impossible.');
        }
        return;
      }
      setResult({
        valid: Boolean(data.valid),
        created: Number(data.created) || 0,
        would_create: data.would_create,
        errors: Array.isArray(data.errors) ? data.errors : []
      });
      if (!dry) onImported();
    } catch (err: any) {
      setError(err?.message || 'Import impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" role="presentation">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="csv-import-title"
        className="w-full sm:max-w-2xl max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-surface-container border border-surface-container-highest/60 p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 id="csv-import-title" className="font-headline font-bold text-base flex items-center gap-2">
              <Upload className="w-5 h-5 text-primary" /> {config.title}
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              {config.description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-surface-container-high flex items-center justify-center text-on-surface-variant"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 p-3 text-pos-badge text-on-surface-variant space-y-1">
          <p><strong className="text-on-surface">Colonnes requises :</strong> {config.required}.</p>
          <p><strong className="text-on-surface">Optionnelles :</strong> {config.optional}.</p>
          <p>Une erreur annule tout l’import. Utilisez « Vérifier » avant d’importer.</p>
        </div>

        <label className="text-xs font-bold text-on-surface-variant">
          Fichier CSV
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={async event => {
              const file = event.target.files?.[0];
              if (!file) return;
              setCsv(await file.text());
              setResult(null);
              setError(null);
            }}
            className="mt-1 block w-full text-xs"
          />
        </label>

        <label className="text-xs font-bold text-on-surface-variant">
          Contenu CSV
          <textarea
            value={csv}
            onChange={event => setCsv(event.target.value)}
            rows={8}
            placeholder={config.template}
            className="mt-1 w-full rounded-xl bg-surface-container-lowest border border-surface-container-highest/60 px-3 py-2 font-mono text-xs text-on-surface"
          />
        </label>

        <button
          type="button"
          onClick={() => setCsv(config.template)}
          className="self-start min-h-[36px] px-3 rounded-lg border border-surface-container-highest/60 text-pos-badge font-bold text-on-surface-variant"
        >
          Utiliser un exemple
        </button>

        <label className="flex items-center gap-2 text-xs font-bold text-on-surface-variant">
          <input
            type="checkbox"
            checked={dryRun}
            onChange={event => setDryRun(event.target.checked)}
            className="w-4 h-4"
          />
          Vérifier sans enregistrer
        </label>

        {error && (
          <div role="alert" className="rounded-xl border border-error/30 bg-error/10 p-3 text-xs font-bold text-error flex items-center gap-2">
            <AlertCircle className="w-4 h-4" /> {error}
          </div>
        )}

        {result && (
          <div className="rounded-xl border border-surface-container-highest/60 bg-surface-container-lowest p-3 text-xs space-y-2">
            <div className={`font-bold flex items-center gap-2 ${result.valid ? 'text-success' : 'text-error'}`}>
              {result.valid ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
              {result.valid
                ? `${result.created || result.would_create || 0} ligne(s) valide(s).`
                : 'Import refusé, aucune ligne enregistrée.'}
            </div>
            {result.errors.length > 0 && (
              <ul className="space-y-1 max-h-40 overflow-y-auto">
                {result.errors.map(item => (
                  <li key={`${item.row}-${item.error}`} className="text-error">
                    Ligne {item.row} : {item.error}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy || !csv.trim()}
            onClick={() => void runImport(true)}
            className="min-h-[44px] px-4 rounded-xl border border-surface-container-highest/60 text-xs font-bold disabled:opacity-50"
          >
            Vérifier
          </button>
          <button
            type="button"
            disabled={busy || !csv.trim() || dryRun}
            onClick={() => void runImport(false)}
            className="min-h-[44px] px-4 rounded-xl bg-primary-container text-on-primary-container text-xs font-bold disabled:opacity-50"
          >
            {busy ? 'Import…' : 'Importer'}
          </button>
        </div>
      </div>
    </div>
  );
};
