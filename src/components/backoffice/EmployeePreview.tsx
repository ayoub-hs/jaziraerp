import React, { useEffect, useState } from 'react';
import { Eye, RefreshCw } from 'lucide-react';
import type { CapabilityKey } from '../../../shared/capabilities.js';

interface CapabilityResponse {
  capabilities?: Partial<Record<CapabilityKey, boolean>>;
}

type PreviewState = 'visible' | 'hidden' | 'admin';

interface PreviewRow {
  label: string;
  detail: string;
  state: PreviewState;
}

interface ConditionalRow {
  capability: CapabilityKey;
  label: string;
  whenOn: string;
  whenOff?: string;
  adminWhenOn?: boolean;
}

/**
 * Cashier-facing surfaces, kept in step with `PosApp` and the mobile tools
 * drawer. A disabled capability hides or changes the corresponding action;
 * the server still enforces every rule at write time.
 */
const CORE_ROWS: PreviewRow[] = [
  {
    label: 'Encaisser une vente',
    detail: 'Espèces, carte, portefeuille et crédit selon Paramètres → Paiements.',
    state: 'visible'
  },
  {
    label: 'Paniers en attente, article libre et recherche de prix',
    detail: 'Toujours disponible au comptoir.',
    state: 'visible'
  },
  {
    label: 'Ouvrir et clôturer la caisse',
    detail: 'Comptage à l’aveugle : le montant attendu reste masqué jusqu’à la clôture.',
    state: 'visible'
  },
  {
    label: 'Remboursement',
    detail: 'Espèces jusqu’au montant encaissé ; au-delà, validation administrateur.',
    state: 'visible'
  },
  {
    label: 'File hors-ligne et périphériques',
    detail: 'Les ventes hors-ligne sont synchronisées au retour du réseau.',
    state: 'visible'
  }
];

const CONDITIONAL_ROWS: ConditionalRow[] = [
  {
    capability: 'services.copy_tiers',
    label: 'Services copie et impression',
    whenOn: 'Le bouton Services ouvre les tarifs copie, impression, plastification et reliure.',
    whenOff: 'Le bouton Services est masqué.'
  },
  {
    capability: 'containers',
    label: 'Consignes et emballages',
    whenOn: 'Le caissier peut prêter et retourner un contenant.',
    whenOff: 'Le bouton Consignes et la case de prêt sont masqués.'
  },
  {
    capability: 'instruments',
    label: 'Chèques, traites et virements',
    whenOn: 'Les trois moyens de paiement sont proposés à l’encaissement.',
    whenOff: 'Les trois moyens de paiement sont masqués et refusés par le serveur.'
  },
  {
    capability: 'pos.delivery',
    label: 'Frais de livraison au comptoir',
    whenOn: 'Une ligne de livraison peut être ajoutée à la vente.',
    whenOff: 'Aucune ligne de livraison au comptoir.'
  },
  {
    capability: 'pos.price_approval',
    label: 'Remise ou prix modifié',
    whenOn: 'Validation administrateur obligatoire avant d’encaisser.',
    whenOff: 'Le caissier peut modifier le prix ou accorder une remise.',
    adminWhenOn: true
  }
];

function badge(state: PreviewState): { label: string; className: string } {
  if (state === 'hidden') {
    return { label: 'Masqué', className: 'bg-surface-container-highest/60 text-on-surface-variant' };
  }
  if (state === 'admin') {
    return { label: 'Admin', className: 'bg-info/10 text-info' };
  }
  return { label: 'Visible', className: 'bg-success/10 text-success' };
}

/** Read-only preview of what a cashier sees at the POS for the current capabilities. */
export const EmployeePreview: React.FC = () => {
  const [capabilities, setCapabilities] = useState<Partial<Record<CapabilityKey, boolean>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/capabilities');
      if (!res.ok) throw new Error('Aperçu employé indisponible.');
      const data = (await res.json()) as CapabilityResponse;
      setCapabilities(data?.capabilities || {});
    } catch (err: any) {
      setError(err?.message || 'Aperçu employé indisponible.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const conditionalRows: PreviewRow[] = (capabilities ? CONDITIONAL_ROWS : []).map(row => {
    const enabled = Boolean(capabilities?.[row.capability]);
    return {
      label: row.label,
      detail: enabled ? row.whenOn : row.whenOff || 'Masqué.',
      state: enabled ? (row.adminWhenOn ? 'admin' : 'visible') : 'hidden'
    };
  });

  return (
    <section
      data-testid="employee-preview"
      aria-labelledby="employee-preview-title"
      className="rounded-2xl border border-surface-container-highest/60 bg-surface-container p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="employee-preview-title" className="text-sm font-black text-on-surface flex items-center gap-1.5">
            <Eye className="w-4 h-4 text-primary" aria-hidden="true" />
            Aperçu employé
          </h3>
          <p className="text-xs text-on-surface-variant">
            Ce qu’un caissier voit à la caisse avec la configuration actuelle.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          aria-label="Actualiser l’aperçu employé"
          className="min-w-[44px] min-h-[44px] rounded-xl bg-surface-container-high border border-surface-container-highest/60 flex items-center justify-center disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-error/30 bg-error/10 p-2 text-xs text-error">
          {error}
        </p>
      )}

      {loading && !capabilities && !error && (
        <p className="text-xs text-on-surface-variant">Chargement de l’aperçu…</p>
      )}

      {capabilities && (
        <>
          <ul className="divide-y divide-surface-container-highest/40">
            {[...CORE_ROWS, ...conditionalRows, {
              label: 'Créer un client',
              detail: 'Réservé à un administrateur connecté.',
              state: 'admin' as PreviewState
            }].map(row => {
              const style = badge(row.state);
              return (
                <li key={row.label} className="flex items-start gap-2.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-on-surface">{row.label}</p>
                    <p className="text-xs text-on-surface-variant">{row.detail}</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-bold ${style.className}`}>
                    {style.label}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="text-[11px] text-on-surface-variant">
            Aperçu indicatif : les droits réels restent vérifiés par le serveur à chaque vente.
          </p>
        </>
      )}
    </section>
  );
};
