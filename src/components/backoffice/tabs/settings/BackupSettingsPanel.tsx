import React, { useEffect, useState } from 'react';
import {
  HardDrive,
  FolderCheck,
  DownloadCloud,
  Save,
  CheckCircle2,
  AlertCircle,
  ShieldCheck
} from 'lucide-react';

type ExternalBackupStatus = 'ok' | 'stale' | 'missing' | 'error' | 'disabled';

const STATUS_STYLES: Record<ExternalBackupStatus, { label: string; className: string }> = {
  ok: { label: 'Copie externe à jour', className: 'bg-success/10 text-success border-success/30' },
  stale: { label: 'Copie externe ancienne', className: 'bg-warning/10 text-warning border-warning/30' },
  missing: { label: 'Aucune copie externe', className: 'bg-warning/10 text-warning border-warning/30' },
  error: { label: 'Disque externe inaccessible', className: 'bg-error-container/20 text-error border-error/30' },
  disabled: { label: 'Copie externe désactivée', className: 'bg-surface-container-high text-on-surface-variant border-surface-container-highest/60' }
};

export const BackupSettingsPanel: React.FC = () => {
  const [externalBackupPath, setExternalBackupPath] = useState('');
  const [autoBackupOnZ, setAutoBackupOnZ] = useState(false);
  const [externalSkipped, setExternalSkipped] = useState(false);
  const [sameFilesystem, setSameFilesystem] = useState(false);
  const [testingPath, setTestingPath] = useState(false);
  const [savingStorage, setSavingStorage] = useState(false);
  const [backingUpNow, setBackingUpNow] = useState(false);
  const [storageStatusMsg, setStorageStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [externalStatus, setExternalStatus] = useState<ExternalBackupStatus | null>(null);

  const loadStorageSettings = async () => {
    try {
      const res = await fetch('/api/settings/storage');
      if (res.ok) {
        const data = await res.json();
        setExternalBackupPath(data.external_backup_path || '');
        setAutoBackupOnZ(data.auto_backup_on_z_report === '1');
        setExternalSkipped(data.external_backup_skipped === '1');
        setSameFilesystem(data.external_backup_same_filesystem === true);
      }
    } catch {
      // Keep the last values; the save/test buttons report their own errors.
    }
  };

  const loadReadiness = async () => {
    try {
      const res = await fetch('/api/health/ready');
      if (res.ok) {
        const data = await res.json();
        const status = data.checks?.external_backup;
        if (status && status in STATUS_STYLES) {
          setExternalStatus(status as ExternalBackupStatus);
        }
      }
    } catch {
      // Readiness is advisory; a failed probe must not block the panel.
    }
  };

  useEffect(() => {
    void loadStorageSettings();
    void loadReadiness();
  }, []);

  const handleTestPath = async () => {
    if (!externalBackupPath.trim()) {
      setStorageStatusMsg({ type: 'error', text: 'Veuillez saisir un chemin de dossier.' });
      return;
    }
    setTestingPath(true);
    setStorageStatusMsg(null);
    try {
      const res = await fetch('/api/backups/test-path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: externalBackupPath.trim() })
      });
      const data = await res.json();
      if (!res.ok || !data.accessible) {
        throw new Error(data.error || 'Dossier inaccessible en écriture.');
      }
      setStorageStatusMsg({ type: 'success', text: 'Accès en écriture validé avec succès !' });
      await loadReadiness();
    } catch (err: any) {
      setStorageStatusMsg({ type: 'error', text: err.message || 'Échec du test d\'accès.' });
    } finally {
      setTestingPath(false);
    }
  };

  const handleSaveStorage = async () => {
    setSavingStorage(true);
    setStorageStatusMsg(null);
    try {
      const res = await fetch('/api/settings/storage', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          external_backup_path: externalBackupPath.trim(),
          auto_backup_on_z_report: autoBackupOnZ ? '1' : '0',
          external_backup_skipped: externalSkipped ? '1' : '0'
        })
      });
      if (!res.ok) throw new Error('Échec d\'enregistrement');
      setStorageStatusMsg({ type: 'success', text: 'Paramètres de sauvegarde externe enregistrés.' });
      await loadReadiness();
      setTimeout(() => setStorageStatusMsg(null), 3500);
    } catch (err: any) {
      setStorageStatusMsg({ type: 'error', text: err.message || 'Erreur enregistrement.' });
    } finally {
      setSavingStorage(false);
    }
  };

  const handleManualBackupNow = async () => {
    if (!externalBackupPath.trim()) {
      setStorageStatusMsg({ type: 'error', text: 'Veuillez configurer un chemin de destination.' });
      return;
    }
    setBackingUpNow(true);
    setStorageStatusMsg(null);
    try {
      const res = await fetch('/api/backups/external', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: externalBackupPath.trim() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erreur lors de la sauvegarde');
      setStorageStatusMsg({ type: 'success', text: `Sauvegarde réussie : ${data.backup?.filename || 'OK'}` });
      await loadReadiness();
      setTimeout(() => setStorageStatusMsg(null), 4000);
    } catch (err: any) {
      setStorageStatusMsg({ type: 'error', text: err.message || 'Échec de sauvegarde' });
    } finally {
      setBackingUpNow(false);
    }
  };

  const statusStyle = externalStatus ? STATUS_STYLES[externalStatus] : null;

  return (
    <div className="bg-surface-container p-6 rounded-2xl border border-surface-container-highest/60 shadow-sm space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-secondary/15 border border-secondary/30 flex items-center justify-center text-secondary">
            <HardDrive className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-black text-on-surface">Disque Externe & Sauvegarde Automatique</h2>
            <p className="text-xs text-on-surface-variant font-medium mt-0.5">
              Sauvegardes exportées vers un disque dur externe ou une clé USB montée localement.
            </p>
          </div>
        </div>
        {statusStyle && (
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-pos-badge font-bold border ${statusStyle.className}`}>
            <ShieldCheck className="w-3.5 h-3.5" />
            {statusStyle.label}
          </span>
        )}
      </div>

      {storageStatusMsg && (
        <div
          className={`p-3 rounded-xl border flex items-center gap-2 text-xs font-semibold ${
            storageStatusMsg.type === 'success'
              ? 'bg-success/40 border-success/40 text-success'
              : 'bg-error-container/20 border-error/30 text-error'
          }`}
        >
          {storageStatusMsg.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-success" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-error" />
          )}
          <span>{storageStatusMsg.text}</span>
        </div>
      )}

      <div className="space-y-3 pt-2 border-t border-surface-container-highest/40">
        <div>
          <label className="block text-xs font-bold text-on-surface-variant uppercase tracking-wider mb-1.5">
            Chemin du dossier externe (point de montage USB / Disque)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={externalBackupPath}
              onChange={e => setExternalBackupPath(e.target.value)}
              placeholder="/media/USB_BACKUP/erp_backups"
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-surface-container-highest/60 focus:outline-none focus:border-primary text-xs font-mono font-semibold text-on-surface bg-surface-container-high"
            />
            <button
              type="button"
              onClick={handleTestPath}
              disabled={testingPath || !externalBackupPath.trim()}
              className="px-4 py-2.5 bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-surface-container-highest/60 disabled:opacity-50 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer min-h-[44px]"
            >
              <FolderCheck className="w-4 h-4 text-primary" />
              <span>{testingPath ? 'Test...' : 'Tester accès'}</span>
            </button>
          </div>
          <p className="text-pos-badge text-on-surface-variant mt-1">
            Spécifiez un répertoire accessible en écriture par le serveur (ex: <code>/media/...</code> ou <code>/mnt/...</code>).
          </p>
          {sameFilesystem && (
            <p role="alert" className="text-pos-badge font-bold text-warning mt-1">
              Attention : ce dossier est sur le même système de fichiers que la base — ce n’est pas une vraie copie hors machine.
            </p>
          )}
        </div>

        <div className="flex items-center gap-3 pt-2 min-h-[44px]">
          <input
            type="checkbox"
            id="autoBackupOnZ"
            checked={autoBackupOnZ}
            onChange={e => setAutoBackupOnZ(e.target.checked)}
            className="w-4 h-4 text-primary rounded border-surface-container-highest focus:ring-primary accent-primary"
          />
          <label htmlFor="autoBackupOnZ" className="text-xs font-bold text-on-surface cursor-pointer">
            Déclencher automatiquement une copie externe à chaque clôture de caisse (Rapport Z)
          </label>
        </div>

        <div className="flex items-center gap-3 min-h-[44px]">
          <input
            type="checkbox"
            id="externalBackupSkipped"
            checked={externalSkipped}
            onChange={e => setExternalSkipped(e.target.checked)}
            className="w-4 h-4 text-primary rounded border-surface-container-highest focus:ring-primary accent-primary"
          />
          <label htmlFor="externalBackupSkipped" className="text-xs font-bold text-on-surface cursor-pointer">
            Ignorer explicitement la copie externe (débloque la préparation de l’installation)
          </label>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-3 border-t border-surface-container-highest/40">
          <button
            type="button"
            onClick={handleManualBackupNow}
            disabled={backingUpNow || !externalBackupPath.trim()}
            className="flex items-center justify-center gap-2 px-4 py-2 bg-surface-container-high hover:bg-surface-container-highest border border-surface-container-highest/60 text-on-surface disabled:opacity-50 rounded-xl text-xs font-bold transition-colors cursor-pointer min-h-[44px]"
          >
            <DownloadCloud className="w-4 h-4 text-primary" />
            <span>{backingUpNow ? 'Sauvegarde en cours...' : 'Sauvegarder immédiatement sur le disque'}</span>
          </button>

          <button
            type="button"
            onClick={handleSaveStorage}
            disabled={savingStorage}
            className="flex items-center justify-center gap-2 px-4 py-2 bg-primary hover:bg-primary-hover text-on-primary disabled:opacity-50 rounded-xl text-xs font-bold transition-colors shadow-sm cursor-pointer min-h-[44px]"
          >
            <Save className="w-4 h-4" />
            <span>{savingStorage ? 'Enregistrement...' : 'Enregistrer la destination'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
