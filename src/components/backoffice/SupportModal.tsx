import React, { useEffect, useState } from 'react';
import { Copy, Download, RefreshCw } from 'lucide-react';
import { Modal } from '../shared/Modal.js';

interface SupportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** Build/health/support bundle viewer. Never shows paths, tokens or customer data. */
export const SupportModal: React.FC<SupportModalProps> = ({ isOpen, onClose }) => {
  const [bundle, setBundle] = useState<any | null>(null);
  const [health, setHealth] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [bundleRes, healthRes] = await Promise.all([
        fetch('/api/support/bundle'),
        fetch('/api/health/ready')
      ]);
      const bundleData = await bundleRes.json().catch(() => null);
      const healthData = await healthRes.json().catch(() => null);
      if (!bundleRes.ok) throw new Error(bundleData?.error || 'Support indisponible.');
      setBundle(bundleData);
      setHealth(healthData);
    } catch (err: any) {
      setError(err?.message || 'Support indisponible.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) void load();
  }, [isOpen]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ bundle, health }, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Copie impossible dans ce navigateur.');
    }
  };

  const download = () => {
    const blob = new Blob([JSON.stringify({ bundle, health }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `support-bundle-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="À propos / Support" size="lg">
      <div className="space-y-3 text-xs">
        {error && <div role="alert" className="rounded-xl border border-error/30 bg-error/10 p-2 text-error font-bold">{error}</div>}
        {loading && <div className="text-on-surface-variant">Chargement du diagnostic…</div>}
        {bundle && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-xl bg-surface-container-high p-2"><div className="text-on-surface-variant">Version</div><div className="font-mono font-bold">{bundle.version || '—'}</div></div>
              <div className="rounded-xl bg-surface-container-high p-2"><div className="text-on-surface-variant">Build</div><div className="font-mono font-bold truncate">{bundle.build_id || '—'}</div></div>
              <div className="rounded-xl bg-surface-container-high p-2"><div className="text-on-surface-variant">SQLite</div><div className="font-mono font-bold">{bundle.db?.quick_check || '—'}</div></div>
              <div className="rounded-xl bg-surface-container-high p-2"><div className="text-on-surface-variant">Prêt</div><div className="font-mono font-bold">{health?.status || health?.ready ? 'Oui' : 'Non'}</div></div>
            </div>
            <div className="rounded-xl border border-surface-container-highest/60 p-3">
              <div className="font-bold mb-1">Sauvegarde</div>
              <div className="text-on-surface-variant">{health?.checks?.backup || health?.checks?.backup_age || bundle.backup || '—'}</div>
            </div>
            <div className="rounded-xl border border-surface-container-highest/60 p-3">
              <div className="font-bold mb-1">Compteurs</div>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-1 font-mono">
                {Object.entries(bundle.db?.counts || {}).map(([key, value]) => (
                  <div key={key}><span className="text-on-surface-variant">{key}: </span>{String(value)}</div>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-surface-container-highest/60 p-3">
              <div className="font-bold mb-1">Journal d’audit récent</div>
              <div className="space-y-1 font-mono max-h-40 overflow-y-auto">
                {(bundle.audit_head || []).map((row: any, index: number) => (
                  <div key={`${row.entry_hash}-${index}`} className="truncate">
                    {row.created_at || row.at} · {row.action} · {row.entity_type}
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
        <div className="flex flex-wrap gap-2 justify-end">
          <button type="button" onClick={() => void load()} disabled={loading} className="min-h-[40px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold flex items-center gap-1.5 disabled:opacity-50">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Actualiser
          </button>
          <button type="button" onClick={() => void copy()} className="min-h-[40px] px-3 rounded-xl bg-surface-container-high border border-surface-container-highest/60 font-bold flex items-center gap-1.5">
            <Copy className="w-3.5 h-3.5" /> {copied ? 'Copié' : 'Copier'}
          </button>
          <button type="button" onClick={download} className="min-h-[40px] px-3 rounded-xl bg-primary text-on-primary font-bold flex items-center gap-1.5">
            <Download className="w-3.5 h-3.5" /> Télécharger
          </button>
        </div>
      </div>
    </Modal>
  );
};
