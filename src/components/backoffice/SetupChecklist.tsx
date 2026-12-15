import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';

type CheckStatus = 'ok' | 'warn' | 'blocking';

interface HealthCheck {
  id: string;
  label: string;
  status: CheckStatus;
  message: string;
}

interface HealthResponse {
  status: 'ok' | 'degraded' | 'blocking';
  checks: HealthCheck[];
}

/**
 * Where an admin fixes each health check. The IDs mirror
 * `getCapabilityHealth()` in `server/services/capabilityService.ts`; an
 * unknown check still renders, only without the shortcut.
 */
const FIX_TARGETS: Record<string, { href: string; label: string }> = {
  identity: { href: '/backoffice/settings?section=company', label: 'Entreprise' },
  sale_tax: { href: '/backoffice/settings?section=tax', label: 'Fiscalité' },
  catalog: { href: '/backoffice/catalog', label: 'Catalogue' },
  payments: { href: '/backoffice/settings?section=payments', label: 'Paiements' },
  printer: { href: '/backoffice/settings?section=documents', label: 'Documents' },
  cashier: { href: '/backoffice/cashiers', label: 'Caissiers' },
  backup: { href: '/backoffice/settings?section=backup', label: 'Sauvegardes' },
  external_backup: { href: '/backoffice/settings?section=backup', label: 'Sauvegardes' },
  tej_lock: { href: '/backoffice/settings?section=modules', label: 'Modules' }
};

const STATUS_RANK: Record<CheckStatus, number> = { blocking: 0, warn: 1, ok: 2 };

const STATUS_ICON: Record<CheckStatus, React.ReactNode> = {
  ok: <CheckCircle2 className="w-4 h-4 text-success shrink-0" aria-hidden="true" />,
  warn: <AlertTriangle className="w-4 h-4 text-warning shrink-0" aria-hidden="true" />,
  blocking: <XCircle className="w-4 h-4 text-error shrink-0" aria-hidden="true" />
};

const STATUS_LABEL: Record<CheckStatus, string> = {
  ok: 'Prêt',
  warn: 'À compléter',
  blocking: 'Bloquant'
};

/** First-run setup checklist shown on the admin dashboard. */
export const SetupChecklist: React.FC = () => {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/capabilities/health');
      if (!res.ok) throw new Error('Vérification de configuration indisponible.');
      const data = (await res.json()) as HealthResponse;
      setHealth({
        status: data?.status || 'blocking',
        checks: Array.isArray(data?.checks) ? data.checks : []
      });
    } catch (err: any) {
      setError(err?.message || 'Vérification de configuration indisponible.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const checks = [...(health?.checks || [])].sort(
    (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status]
  );
  const readyCount = checks.filter(check => check.status === 'ok').length;
  const blockingCount = checks.filter(check => check.status === 'blocking').length;
  const progress = checks.length > 0 ? Math.round((readyCount / checks.length) * 100) : 0;
  const overall = blockingCount > 0 ? 'blocking' : readyCount === checks.length && checks.length > 0 ? 'ok' : 'warn';

  return (
    <section
      data-testid="setup-checklist"
      aria-labelledby="setup-checklist-title"
      className="rounded-2xl border border-surface-container-highest/60 bg-surface-container p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="setup-checklist-title" className="text-sm font-black text-on-surface">
            Préparation de l’installation
          </h3>
          <p className="text-xs text-on-surface-variant">
            Vérifiez les points bloquants avant d’ouvrir la caisse aux employés.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!loading && checks.length > 0 && (
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                overall === 'ok'
                  ? 'bg-success/10 text-success'
                  : overall === 'blocking'
                    ? 'bg-error/10 text-error'
                    : 'bg-warning/10 text-warning'
              }`}
            >
              {readyCount}/{checks.length} prêt(s)
            </span>
          )}
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            aria-label="Revérifier la configuration"
            className="min-w-[44px] min-h-[44px] rounded-xl bg-surface-container-high border border-surface-container-highest/60 flex items-center justify-center disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {checks.length > 0 && (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          aria-label="Progression de la configuration"
          className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container-highest/60"
        >
          <div
            className={`h-full rounded-full ${blockingCount > 0 ? 'bg-error' : overall === 'ok' ? 'bg-success' : 'bg-warning'}`}
            style={{ width: `${progress}%` }}
          />
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-xl border border-error/30 bg-error/10 p-2 text-xs text-error">
          {error}
        </p>
      )}

      {loading && checks.length === 0 && !error && (
        <p className="text-xs text-on-surface-variant">Vérification en cours…</p>
      )}

      <ul className="divide-y divide-surface-container-highest/40">
        {checks.map(check => {
          const fix = FIX_TARGETS[check.id];
          return (
            <li key={check.id} className="flex items-start gap-2.5 py-2.5">
              {STATUS_ICON[check.status]}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-on-surface">
                  {check.label}
                  <span className="sr-only"> — {STATUS_LABEL[check.status]}</span>
                </p>
                <p className="text-xs text-on-surface-variant">{check.message}</p>
              </div>
              {check.status !== 'ok' && fix && (
                <a
                  href={fix.href}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-surface-container-highest/60 px-2.5 text-[11px] font-bold text-on-surface hover:bg-surface-container-high"
                >
                  {fix.label}
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
