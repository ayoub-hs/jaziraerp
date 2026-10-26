import React, { useState, useEffect, useRef } from 'react';
import { Settings, Save, CheckCircle2, AlertCircle, RefreshCw, Store, KeyRound, HardDrive, FolderCheck, DownloadCloud } from 'lucide-react';
import { getShopInfo, setCachedShopInfo, type ShopInfo } from '../../services/shopInfo.js';
import { AuthCredentialsModal } from '../shared/AuthCredentialsModal.js';
import { authService } from '../../services/authService.js';
import { DeliveryZonesSettings } from './DeliveryZonesSettings.js';

export const ShopSettingsPanel: React.FC = () => {
  const [shopName, setShopName] = useState('');
  const [shopSubtitle, setShopSubtitle] = useState('');
  const [shopAddress, setShopAddress] = useState('');
  const [shopPhone, setShopPhone] = useState('');
  const [taxId, setTaxId] = useState('');
  const [defaultRetailMarkup, setDefaultRetailMarkup] = useState('');
  const [defaultWholesaleMarkup, setDefaultWholesaleMarkup] = useState('');

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAuthConfigured, setIsAuthConfigured] = useState<boolean>(authService.isConfigured());

  // External Storage Backup config
  const [externalBackupPath, setExternalBackupPath] = useState('');
  const [autoBackupOnZ, setAutoBackupOnZ] = useState(false);
  const [testingPath, setTestingPath] = useState(false);
  const [savingStorage, setSavingStorage] = useState(false);
  const [backingUpNow, setBackingUpNow] = useState(false);
  const [storageStatusMsg, setStorageStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    loadSettings();
    loadStorageSettings();
    authService.syncStatus().then(st => setIsAuthConfigured(st.configured));
  }, []);

  const loadStorageSettings = async () => {
    try {
      const res = await fetch('/api/settings/storage');
      if (res.ok) {
        const data = await res.json();
        setExternalBackupPath(data.external_backup_path || '');
        setAutoBackupOnZ(data.auto_backup_on_z_report === '1');
      }
    } catch {}
  };

  const loadSettings = async () => {
    try {
      setIsLoading(true);
      // Initialize with cached info first
      const cached = getShopInfo();
      setShopName(cached.shop_name);
      setShopSubtitle(cached.shop_subtitle);
      setShopAddress(cached.shop_address);
      setShopPhone(cached.shop_phone);
      setTaxId(cached.tax_id);
      setDefaultRetailMarkup(cached.default_retail_markup_percent || '');
      setDefaultWholesaleMarkup(cached.default_wholesale_markup_percent || '');

      const res = await fetch('/api/settings/shop');
      if (res.ok) {
        const data: ShopInfo = await res.json();
        setShopName(data.shop_name);
        setShopSubtitle(data.shop_subtitle);
        setShopAddress(data.shop_address);
        setShopPhone(data.shop_phone);
        setTaxId(data.tax_id);
        setDefaultRetailMarkup(data.default_retail_markup_percent || '');
        setDefaultWholesaleMarkup(data.default_wholesale_markup_percent || '');
        setCachedShopInfo(data);
      }
    } catch (err: any) {
      console.warn('[ShopSettingsPanel] Failed to load settings from server:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingRef.current) return;
    isSavingRef.current = true;
    setIsSaving(true);
    setStatusMsg(null);

    try {
      const payload = {
        shop_name: shopName,
        shop_subtitle: shopSubtitle,
        shop_address: shopAddress,
        shop_phone: shopPhone,
        tax_id: taxId,
        default_retail_markup_percent: defaultRetailMarkup,
        default_wholesale_markup_percent: defaultWholesaleMarkup
      };

      const res = await fetch('/api/settings/shop', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Erreur lors de la sauvegarde des paramètres' }));
        throw new Error(err.error || 'Erreur lors de la sauvegarde des paramètres');
      }

      const saved: ShopInfo = await res.json();
      setShopName(saved.shop_name);
      setShopSubtitle(saved.shop_subtitle);
      setShopAddress(saved.shop_address);
      setShopPhone(saved.shop_phone);
      setTaxId(saved.tax_id);
      setDefaultRetailMarkup(saved.default_retail_markup_percent || '');
      setDefaultWholesaleMarkup(saved.default_wholesale_markup_percent || '');
      setCachedShopInfo(saved);

      setStatusMsg({
        type: 'success',
        text: 'Paramètres enregistrés avec succès'
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: err.message || 'Erreur inconnue lors de la sauvegarde'
      });
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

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
          auto_backup_on_z_report: autoBackupOnZ ? '1' : '0'
        })
      });
      if (!res.ok) throw new Error('Échec d\'enregistrement');
      setStorageStatusMsg({ type: 'success', text: 'Paramètres de sauvegarde externe enregistrés.' });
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
        body: JSON.stringify({ destination_dir: externalBackupPath.trim() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erreur lors de la sauvegarde');
      setStorageStatusMsg({ type: 'success', text: `Sauvegarde réussie : ${data.backup?.filename || 'OK'}` });
      setTimeout(() => setStorageStatusMsg(null), 4000);
    } catch (err: any) {
      setStorageStatusMsg({ type: 'error', text: err.message || 'Échec de sauvegarde' });
    } finally {
      setBackingUpNow(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Header */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
            <Store className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900">Paramètres de l'entreprise</h1>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Coordonnées et mentions légales figurant sur les reçus thermiques et factures A4.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadSettings}
          disabled={isLoading || isSaving}
          className="p-2 text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
          title="Rafraîchir"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Status Notifications */}
      {statusMsg && (
        <div
          className={`p-4 rounded-xl border flex items-center gap-2 text-sm ${
            statusMsg.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {statusMsg.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="w-5 h-5 shrink-0 text-rose-600" />
          )}
          <span className="font-semibold">{statusMsg.text}</span>
        </div>
      )}

      {/* Settings Form */}
      <form onSubmit={handleSave} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-5">
        {/* Shop Name */}
        <div>
          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
            Nom de l'entreprise *
          </label>
          <input
            type="text"
            required
            maxLength={60}
            value={shopName}
            onChange={e => setShopName(e.target.value)}
            placeholder="Société Al Jazira SHSP"
            disabled={isLoading || isSaving}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm font-semibold text-slate-900 bg-white disabled:bg-slate-50"
          />
          <p className="text-pos-badge text-slate-600 mt-1">Affiché en en-tête principal (max 60 caractères).</p>
        </div>

        {/* Shop Subtitle */}
        <div>
          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
            Sous-titre
          </label>
          <input
            type="text"
            maxLength={60}
            value={shopSubtitle}
            onChange={e => setShopSubtitle(e.target.value)}
            placeholder="Détergents & Hygiène"
            disabled={isLoading || isSaving}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm font-semibold text-slate-900 bg-white disabled:bg-slate-50"
          />
          <p className="text-pos-badge text-slate-600 mt-1">Activité ou slogan, affiché sous le nom (max 60 caractères).</p>
        </div>

        {/* Address */}
        <div>
          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
            Adresse
          </label>
          <input
            type="text"
            maxLength={120}
            value={shopAddress}
            onChange={e => setShopAddress(e.target.value)}
            placeholder="Rue …, El May, Djerba"
            disabled={isLoading || isSaving}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm font-semibold text-slate-900 bg-white disabled:bg-slate-50"
          />
          <p className="text-pos-badge text-slate-600 mt-1">Adresse physique complète (max 120 caractères). Si vide, non imprimée.</p>
        </div>

        {/* Grid: Phone & Tax ID */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Phone */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Téléphone
            </label>
            <input
              type="text"
              maxLength={30}
              value={shopPhone}
              onChange={e => setShopPhone(e.target.value)}
              placeholder="+216 …"
              disabled={isLoading || isSaving}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm font-semibold text-slate-900 bg-white disabled:bg-slate-50"
            />
            <p className="text-pos-badge text-slate-600 mt-1">Numéro de contact (max 30 caractères). Si vide, non imprimé.</p>
          </div>

          {/* Tax ID */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Matricule fiscal (MF)
            </label>
            <input
              type="text"
              maxLength={30}
              value={taxId}
              onChange={e => setTaxId(e.target.value)}
              placeholder="0000000/A/M/000"
              disabled={isLoading || isSaving}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm font-mono font-semibold text-slate-900 bg-white disabled:bg-slate-50"
            />
            <p className="text-pos-badge text-slate-600 mt-1">Identifiant fiscal légal (max 30 caractères).</p>
          </div>
        </div>

        {/* Default Markups for Pricing Suggestions */}
        <div className="pt-3 border-t border-slate-100">
          <h2 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
            Marges par défaut (%)
          </h2>
          <p className="text-pos-badge text-slate-600 mb-3">
            Pourcentages de marge utilisés pour suggérer les prix de vente dans le formulaire de création de produit. Laisser vide si aucune suggestion par défaut.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Marge détail par défaut (%)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="1000"
                value={defaultRetailMarkup}
                onChange={e => setDefaultRetailMarkup(e.target.value)}
                placeholder="ex: 30"
                disabled={isLoading || isSaving}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm font-mono font-semibold text-slate-900 bg-white disabled:bg-slate-50"
              />
              <p className="text-pos-badge text-slate-600 mt-1">Entre 0 et 1000 % (ex: 30 pour 30%).</p>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Marge gros par défaut (%)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="1000"
                value={defaultWholesaleMarkup}
                onChange={e => setDefaultWholesaleMarkup(e.target.value)}
                placeholder="ex: 20"
                disabled={isLoading || isSaving}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-sm font-mono font-semibold text-slate-900 bg-white disabled:bg-slate-50"
              />
              <p className="text-pos-badge text-slate-600 mt-1">Entre 0 et 1000 % (ex: 20 pour 20%).</p>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="pt-3 border-t border-slate-100 flex items-center justify-end">
          <button
            type="submit"
            disabled={isLoading || isSaving}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold text-sm shadow-sm transition-all active:scale-95"
          >
            {isSaving ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>Enregistrer</span>
          </button>
        </div>
      </form>

      {/* Delivery Zones Section */}
      <DeliveryZonesSettings />

      {/* Security Section */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
            <KeyRound className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900">Sécurité</h2>
            <p className="text-xs text-slate-600 font-medium mt-0.5">
              Code PIN de déverrouillage de caisse et mot de passe principal administrateur.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <div>
            <div className="text-xs font-bold text-slate-700">
              {isAuthConfigured ? 'Sécurité configurée' : 'Sécurité non configurée'}
            </div>
            <p className="text-pos-badge text-slate-600 mt-0.5">
              {isAuthConfigured
                ? 'Le code PIN et le mot de passe principal sont actifs.'
                : 'Définissez un code PIN pour verrouiller l\'accès à la caisse.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsAuthModalOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold transition-colors shadow-sm"
          >
            <KeyRound className="w-3.5 h-3.5 text-blue-400" />
            <span>{isAuthConfigured ? 'Modifier le code PIN / MDP' : 'Configurer le code PIN'}</span>
          </button>
        </div>
      </div>

      {/* External Storage & Auto-Backup */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-center text-purple-600">
            <HardDrive className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900">Disque Externe & Sauvegarde Automatique</h2>
            <p className="text-xs text-slate-600 font-medium mt-0.5">
              Sauvegardes exportées vers un disque dur externe ou une clé USB montée localement.
            </p>
          </div>
        </div>

        {storageStatusMsg && (
          <div
            className={`p-3 rounded-xl border flex items-center gap-2 text-xs font-semibold ${
              storageStatusMsg.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {storageStatusMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            )}
            <span>{storageStatusMsg.text}</span>
          </div>
        )}

        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Chemin du dossier externe (point de montage USB / Disque)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={externalBackupPath}
                onChange={e => setExternalBackupPath(e.target.value)}
                placeholder="/media/cyberhero/USB_BACKUP/jazira_backups"
                className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500 text-xs font-mono font-semibold text-slate-900 bg-white"
              />
              <button
                type="button"
                onClick={handleTestPath}
                disabled={testingPath || !externalBackupPath.trim()}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 disabled:opacity-50 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <FolderCheck className="w-4 h-4 text-purple-600" />
                <span>{testingPath ? 'Test...' : 'Tester accès'}</span>
              </button>
            </div>
            <p className="text-pos-badge text-slate-500 mt-1">
              Spécifiez un répertoire accessible en écriture par le serveur (ex: <code>/media/...</code> ou <code>/mnt/...</code>).
            </p>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <input
              type="checkbox"
              id="autoBackupOnZ"
              checked={autoBackupOnZ}
              onChange={e => setAutoBackupOnZ(e.target.checked)}
              className="w-4 h-4 text-purple-600 rounded border-slate-300 focus:ring-purple-500"
            />
            <label htmlFor="autoBackupOnZ" className="text-xs font-bold text-slate-700 cursor-pointer">
              Déclencher automatiquement une copie externe à chaque clôture de caisse (Rapport Z)
            </label>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={handleManualBackupNow}
              disabled={backingUpNow || !externalBackupPath.trim()}
              className="flex items-center gap-2 px-4 py-2 bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-700 disabled:opacity-50 rounded-xl text-xs font-bold transition-colors"
            >
              <DownloadCloud className="w-4 h-4" />
              <span>{backingUpNow ? 'Sauvegarde en cours...' : 'Sauvegarder immédiatement sur le disque'}</span>
            </button>

            <button
              type="button"
              onClick={handleSaveStorage}
              disabled={savingStorage}
              className="flex items-center gap-2 px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50 rounded-xl text-xs font-bold transition-colors shadow-sm"
            >
              <Save className="w-4 h-4" />
              <span>{savingStorage ? 'Enregistrement...' : 'Enregistrer la destination'}</span>
            </button>
          </div>
        </div>
      </div>

      <AuthCredentialsModal
        isOpen={isAuthModalOpen}
        mode={isAuthConfigured ? 'CHANGE' : 'SETUP'}
        onClose={() => setIsAuthModalOpen(false)}
        onSuccess={() => {
          setIsAuthConfigured(true);
          setIsAuthModalOpen(false);
        }}
      />
    </div>
  );
};
