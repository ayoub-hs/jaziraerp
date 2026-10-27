import React, { useState } from 'react';
import { Server, Check, Loader2 } from 'lucide-react';
import { setServerUrl, validateServerUrl, DEFAULT_SERVER_URL, EXAMPLE_SERVER_URL } from '../../services/serverUrl.js';

interface ServerSetupProps {
  onSaved: (url: string) => void;
}

/**
 * First-launch gate for the native mobile build: the bundled UI has no
 * same-origin server, so the cashier enters the shop PC address once
 * (prefilled with Tailscale / cloud URL). Saved on-device.
 */
export const ServerSetup: React.FC<ServerSetupProps> = ({ onSaved }) => {
  const [url, setUrl] = useState(DEFAULT_SERVER_URL);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fallbackExample = DEFAULT_SERVER_URL || EXAMPLE_SERVER_URL;
  const normalized = url.trim().replace(/\/+$/, '');

  const handleSave = async () => {
    setError(null);
    const validation = validateServerUrl(url);
    if (!validation.valid) {
      setError(validation.error || `Adresse invalide. Exemple: ${fallbackExample}`);
      return;
    }
    setTesting(true);
    try {
      // absolute fetch: the startup patch only rewrites root-relative paths
      const res = await fetch(`${normalized}/api/sync/pull`);
      if (!res.ok) {
        setError(`Serveur injoignable (HTTP ${res.status}). Vérifiez l'adresse et le réseau.`);
        return;
      }
      setServerUrl(normalized);
      onSaved(normalized);
    } catch (err: any) {
      setError(`Serveur injoignable (${err.message || 'réseau'}). Vérifiez le Wi-Fi / LAN.`);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="bg-surface-container rounded-2xl shadow-2xl max-w-sm w-full p-6 space-y-4 border border-surface-container-highest/60 text-on-surface">
        <div className="flex items-center gap-2">
          <Server className="w-6 h-6 text-primary" />
          <h1 className="text-lg font-black text-on-surface">Connexion au serveur</h1>
        </div>
        <p className="text-xs text-on-surface-variant font-semibold">
          Entrez l'adresse du serveur ERP. Exemple: <span className="font-mono text-primary">{fallbackExample}</span>
        </p>
        <input
          type="url"
          inputMode="url"
          value={url}
          onChange={e => setUrl(e.target.value)}
          placeholder={fallbackExample}
          className="w-full font-mono text-sm px-3 py-2.5 border border-surface-container-highest/60 rounded-xl focus:border-primary focus:ring-1 focus:ring-primary/20 outline-none bg-surface-container-high text-on-surface"
        />
        {error && (
          <div className="p-2.5 bg-error-container/20 border border-error/30 text-error rounded-xl text-xs font-bold">
            {error}
          </div>
        )}
        <button
          onClick={handleSave}
          disabled={testing}
          className="w-full py-3 bg-primary hover:bg-primary-hover disabled:opacity-50 text-on-primary font-bold rounded-xl shadow text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer min-h-[44px]"
        >
          {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          {testing ? 'Test de connexion...' : 'Tester & Enregistrer'}
        </button>
      </div>
    </div>
  );
};
