import React, { useEffect, useState } from 'react';
import { AlertTriangle, Fingerprint, History, RefreshCw, ShieldAlert } from 'lucide-react';
import { formatDateTime } from '../../../utils/formatters.js';
import { Modal } from '../../shared/Modal.js';

interface Paged<T> {
  rows: T[];
  total: number;
  limit: number;
  offset: number;
}

interface DeviceTokenRow {
  id: string;
  cashier_id: string;
  cashier_name: string;
  device_id: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
}

interface AuthSessionRow {
  id: string;
  cashier_name: string;
  role: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
  user_agent: string | null;
  ip: string | null;
}

interface AuditRow {
  id: string;
  at: string;
  actor_name: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata_json: string | null;
}

interface ExceptionRow extends AuditRow {
  before_json: string | null;
  after_json: string | null;
  device_id: string | null;
  counter_name: string | null;
  register_session_id: string | null;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  exception_type: string | null;
}

const PAGE_SIZE = 20;

const EMPTY_PAGE = { rows: [], total: 0, limit: PAGE_SIZE, offset: 0 };

function statusOf(row: { revoked_at: string | null; expires_at: string }): 'ACTIVE' | 'REVOKED' | 'EXPIRED' {
  if (row.revoked_at) return 'REVOKED';
  if (new Date(row.expires_at).getTime() <= Date.now()) return 'EXPIRED';
  return 'ACTIVE';
}

function StatusBadge({ row }: { row: { revoked_at: string | null; expires_at: string } }) {
  const status = statusOf(row);
  const tone =
    status === 'ACTIVE'
      ? 'bg-success/15 text-success border-success/30'
      : status === 'REVOKED'
        ? 'bg-error/15 text-error border-error/30'
        : 'bg-warning/15 text-warning border-warning/30';
  const label = status === 'ACTIVE' ? 'Actif' : status === 'REVOKED' ? 'Révoqué' : 'Expiré';
  return <span className={`px-2 py-0.5 rounded border text-pos-badge font-bold ${tone}`}>{label}</span>;
}

function Pager({
  page,
  total,
  onPage
}: {
  page: Paged<unknown>;
  total: number;
  onPage: (offset: number) => void;
}) {
  const from = total === 0 ? 0 : page.offset + 1;
  const to = Math.min(total, page.offset + page.limit);
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-surface-container-highest/60 text-pos-badge text-on-surface-variant">
      <span>{from}–{to} sur {total}</span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page.offset === 0}
          onClick={() => onPage(Math.max(0, page.offset - page.limit))}
          className="min-h-[36px] px-2.5 rounded-lg border border-surface-container-highest/60 font-bold disabled:opacity-40"
        >
          Précédent
        </button>
        <button
          type="button"
          disabled={page.offset + page.limit >= total}
          onClick={() => onPage(page.offset + page.limit)}
          className="min-h-[36px] px-2.5 rounded-lg border border-surface-container-highest/60 font-bold disabled:opacity-40"
        >
          Suivant
        </button>
      </div>
    </div>
  );
}

/**
 * ADMIN-only security surface: hash-chained audit trail, revocable cashier
 * device credentials and login history. It never receives token hashes.
 */
export const SecurityTab: React.FC = () => {
  const [devices, setDevices] = useState<Paged<DeviceTokenRow>>(EMPTY_PAGE);
  const [sessions, setSessions] = useState<Paged<AuthSessionRow>>(EMPTY_PAGE);
  const [audit, setAudit] = useState<Paged<AuditRow>>(EMPTY_PAGE);
  const [auditActions, setAuditActions] = useState<Array<{ action: string; count: number }>>([]);
  const [exceptions, setExceptions] = useState<Paged<ExceptionRow>>(EMPTY_PAGE);
  const [deviceOffset, setDeviceOffset] = useState(0);
  const [sessionOffset, setSessionOffset] = useState(0);
  const [auditOffset, setAuditOffset] = useState(0);
  const [exceptionOffset, setExceptionOffset] = useState(0);
  const [auditAction, setAuditAction] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [exceptionSeverity, setExceptionSeverity] = useState('');
  const [exceptionSearch, setExceptionSearch] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<DeviceTokenRow | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    Promise.all([
      fetch(`/api/security/device-tokens?limit=${PAGE_SIZE}&offset=${deviceOffset}`).then(res => res.json()),
      fetch(`/api/security/sessions?limit=${PAGE_SIZE}&offset=${sessionOffset}`).then(res => res.json())
    ])
      .then(([deviceData, sessionData]) => {
        if (!alive) return;
        setDevices(deviceData);
        setSessions(sessionData);
      })
      .catch((err: any) => {
        if (alive) setError(err?.message || 'Sécurité indisponible.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [deviceOffset, sessionOffset, reloadKey]);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(auditOffset)
      });
      if (auditAction) params.set('action', auditAction);
      if (auditSearch.trim()) params.set('search', auditSearch.trim());
      fetch(`/api/security/audit?${params.toString()}`)
        .then(res => res.json())
        .then(data => {
          if (!alive) return;
          setAudit(data);
          if (Array.isArray(data.actions)) setAuditActions(data.actions);
        })
        .catch((err: any) => {
          if (alive) setError(err?.message || 'Journal d’audit indisponible.');
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [auditOffset, auditAction, auditSearch, reloadKey]);

  useEffect(() => {
    setAuditOffset(0);
  }, [auditAction, auditSearch]);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(exceptionOffset)
      });
      if (exceptionSeverity) params.set('severity', exceptionSeverity);
      if (exceptionSearch.trim()) params.set('search', exceptionSearch.trim());
      fetch(`/api/security/exceptions?${params.toString()}`)
        .then(res => res.json())
        .then(data => {
          if (alive) setExceptions(data);
        })
        .catch((err: any) => {
          if (alive) setError(err?.message || 'Journal des exceptions indisponible.');
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [exceptionOffset, exceptionSeverity, exceptionSearch, reloadKey]);

  useEffect(() => {
    setExceptionOffset(0);
  }, [exceptionSeverity, exceptionSearch]);

  const refresh = () => setReloadKey(key => key + 1);

  const revokeDevice = async () => {
    if (!revokeTarget) return;
    setRevokeBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/security/device-tokens/${revokeTarget.id}/revoke`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Révocation impossible.');
      setRevokeTarget(null);
      refresh();
    } catch (err: any) {
      setError(err?.message || 'Révocation impossible.');
    } finally {
      setRevokeBusy(false);
    }
  };

  const metadataPreview = (row: AuditRow): string => {
    if (!row.metadata_json) return '—';
    try {
      const parsed = JSON.parse(row.metadata_json);
      return Object.entries(parsed || {})
        .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
        .join(' · ')
        .slice(0, 140) || '—';
    } catch {
      return row.metadata_json.slice(0, 140);
    }
  };

  const severityTone = (severity: ExceptionRow['severity']): string =>
    severity === 'CRITICAL'
      ? 'bg-error/15 text-error border-error/30'
      : severity === 'WARNING'
        ? 'bg-warning/15 text-warning border-warning/30'
        : 'bg-info/15 text-info border-info/30';

  const csvCell = (value: unknown): string => `"${String(value ?? '').replace(/"/g, '""')}"`;

  const parseJson = (value: string | null): unknown => {
    if (!value) return null;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  };

  const exportExceptions = () => {
    const header = ['date', 'severity', 'type', 'action', 'actor', 'role', 'device', 'counter', 'entity', 'before', 'after'];
    const lines = exceptions.rows.map(row => [
      row.at,
      row.severity,
      row.exception_type,
      row.action,
      row.actor_name,
      row.actor_role,
      row.device_id,
      row.counter_name,
      `${row.entity_type}${row.entity_id ? `/${row.entity_id}` : ''}`,
      row.before_json,
      row.after_json
    ].map(csvCell).join(','));
    const blob = new Blob([[header.join(','), ...lines].join('\r\n')], {
      type: 'text/csv;charset=utf-8'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `exceptions-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4" data-testid="security-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-black text-on-surface">Sécurité & journal</h2>
          <p className="text-xs text-on-surface-variant">
            Appareils de caisse, historique de connexion et journal d’audit chaîné.
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="min-h-[44px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Actualiser
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-error/30 bg-error/10 p-3 text-xs text-error flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
        <section className="rounded-2xl border border-surface-container-highest/60 bg-surface-container overflow-hidden">
          <header className="flex items-center gap-2 px-4 py-3 border-b border-surface-container-highest/60 bg-surface-container-high">
            <Fingerprint className="w-4 h-4 text-primary" />
            <h3 className="text-xs font-bold uppercase tracking-wider">Appareils de caisse</h3>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-pos-body min-w-[560px]">
              <thead className="bg-surface-container-high/60 text-pos-caption uppercase text-on-surface-variant">
                <tr>
                  <th className="py-2 px-3">Caissier</th>
                  <th className="py-2 px-3">Appareil</th>
                  <th className="py-2 px-3">Dernière activité</th>
                  <th className="py-2 px-3">Statut</th>
                  <th className="py-2 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40">
                {devices.rows.map(row => (
                  <tr key={row.id}>
                    <td className="py-2 px-3 font-bold">{row.cashier_name}</td>
                    <td className="py-2 px-3 font-mono text-pos-badge">{row.device_id}</td>
                    <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(row.last_seen_at)}</td>
                    <td className="py-2 px-3"><StatusBadge row={row} /></td>
                    <td className="py-2 px-3 text-right">
                      {statusOf(row) === 'ACTIVE' ? (
                        <button
                          type="button"
                          onClick={() => setRevokeTarget(row)}
                          className="min-h-[36px] px-2.5 rounded-lg bg-error/10 border border-error/30 text-error font-bold text-pos-badge"
                        >
                          Révoquer
                        </button>
                      ) : (
                        <span className="text-on-surface-variant">—</span>
                      )}
                    </td>
                  </tr>
                ))}
                {devices.rows.length === 0 && (
                  <tr><td colSpan={5} className="p-6 text-center text-on-surface-variant">Aucun appareil enregistré.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <Pager page={devices} total={devices.total} onPage={setDeviceOffset} />
        </section>

        <section className="rounded-2xl border border-surface-container-highest/60 bg-surface-container overflow-hidden">
          <header className="flex items-center gap-2 px-4 py-3 border-b border-surface-container-highest/60 bg-surface-container-high">
            <History className="w-4 h-4 text-primary" />
            <h3 className="text-xs font-bold uppercase tracking-wider">Historique de connexion</h3>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-pos-body min-w-[560px]">
              <thead className="bg-surface-container-high/60 text-pos-caption uppercase text-on-surface-variant">
                <tr>
                  <th className="py-2 px-3">Utilisateur</th>
                  <th className="py-2 px-3">Rôle</th>
                  <th className="py-2 px-3">Connexion</th>
                  <th className="py-2 px-3">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container-highest/40">
                {sessions.rows.map(row => (
                  <tr key={row.id}>
                    <td className="py-2 px-3 font-bold">{row.cashier_name}</td>
                    <td className="py-2 px-3 text-on-surface-variant">{row.role}</td>
                    <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">{formatDateTime(row.created_at)}</td>
                    <td className="py-2 px-3"><StatusBadge row={row} /></td>
                  </tr>
                ))}
                {sessions.rows.length === 0 && (
                  <tr><td colSpan={4} className="p-6 text-center text-on-surface-variant">Aucune connexion enregistrée.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <Pager page={sessions} total={sessions.total} onPage={setSessionOffset} />
        </section>
      </div>

      <section className="rounded-2xl border border-surface-container-highest/60 bg-surface-container overflow-hidden">
        <header className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-surface-container-highest/60 bg-surface-container-high">
          <ShieldAlert className="w-4 h-4 text-primary" />
          <h3 className="text-xs font-bold uppercase tracking-wider">Journal d’audit</h3>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrer par action"
              value={auditAction}
              onChange={event => setAuditAction(event.target.value)}
              className="min-h-[36px] px-2 rounded-lg bg-surface-container border border-surface-container-highest/60 text-xs"
            >
              <option value="">Toutes les actions</option>
              {auditActions.map(item => (
                <option key={item.action} value={item.action}>{item.action} ({item.count})</option>
              ))}
            </select>
            <input
              aria-label="Rechercher dans le journal"
              value={auditSearch}
              onChange={event => setAuditSearch(event.target.value)}
              placeholder="Acteur, action, identifiant…"
              className="min-h-[36px] px-2.5 rounded-lg bg-surface-container border border-surface-container-highest/60 text-xs w-56"
            />
          </div>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-pos-body min-w-[760px]">
            <thead className="bg-surface-container-high/60 text-pos-caption uppercase text-on-surface-variant">
              <tr>
                <th className="py-2 px-3">Date</th>
                <th className="py-2 px-3">Acteur</th>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 px-3">Entité</th>
                <th className="py-2 px-3">Détail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {audit.rows.map(row => (
                <tr key={row.id}>
                  <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge whitespace-nowrap">{formatDateTime(row.at)}</td>
                  <td className="py-2 px-3">
                    <div className="font-bold">{row.actor_name}</div>
                    <div className="text-pos-badge text-on-surface-variant">{row.actor_role}</div>
                  </td>
                  <td className="py-2 px-3 font-mono text-pos-badge font-bold">{row.action}</td>
                  <td className="py-2 px-3 text-on-surface-variant">
                    {row.entity_type}{row.entity_id ? ` · ${row.entity_id}` : ''}
                  </td>
                  <td className="py-2 px-3 text-on-surface-variant text-pos-badge max-w-[320px] truncate" title={metadataPreview(row)}>
                    {metadataPreview(row)}
                  </td>
                </tr>
              ))}
              {audit.rows.length === 0 && (
                <tr><td colSpan={5} className="p-6 text-center text-on-surface-variant">Aucun événement pour ce filtre.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager page={audit} total={audit.total} onPage={setAuditOffset} />
      </section>

      <section
        data-testid="security-exceptions"
        className="rounded-2xl border border-surface-container-highest/60 bg-surface-container overflow-hidden"
      >
        <header className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-surface-container-highest/60 bg-surface-container-high">
          <ShieldAlert className="w-4 h-4 text-warning" />
          <h3 className="text-xs font-bold uppercase tracking-wider">Journal des exceptions</h3>
          <span className="text-pos-badge text-on-surface-variant">Lecture seule</span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrer par sévérité"
              value={exceptionSeverity}
              onChange={event => setExceptionSeverity(event.target.value)}
              className="min-h-[36px] px-2 rounded-lg bg-surface-container border border-surface-container-highest/60 text-xs"
            >
              <option value="">Toutes les sévérités</option>
              <option value="WARNING">Avertissement</option>
              <option value="CRITICAL">Critique</option>
              <option value="INFO">Info</option>
            </select>
            <input
              aria-label="Rechercher dans les exceptions"
              value={exceptionSearch}
              onChange={event => setExceptionSearch(event.target.value)}
              placeholder="Type, action, identifiant…"
              className="min-h-[36px] px-2.5 rounded-lg bg-surface-container border border-surface-container-highest/60 text-xs w-56"
            />
            <button
              type="button"
              onClick={exportExceptions}
              disabled={exceptions.rows.length === 0}
              className="min-h-[36px] px-2.5 rounded-lg border border-surface-container-highest/60 text-xs font-bold disabled:opacity-40"
            >
              Exporter CSV
            </button>
          </div>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-pos-body min-w-[860px]">
            <thead className="bg-surface-container-high/60 text-pos-caption uppercase text-on-surface-variant">
              <tr>
                <th className="py-2 px-3">Date</th>
                <th className="py-2 px-3">Sévérité</th>
                <th className="py-2 px-3">Type</th>
                <th className="py-2 px-3">Acteur</th>
                <th className="py-2 px-3">Appareil / caisse</th>
                <th className="py-2 px-3">Détail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container-highest/40">
              {exceptions.rows.map(row => (
                <tr key={row.id} data-testid="security-exception-row">
                  <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge whitespace-nowrap">{formatDateTime(row.at)}</td>
                  <td className="py-2 px-3">
                    <span className={`px-2 py-0.5 rounded border text-pos-badge font-bold ${severityTone(row.severity)}`}>
                      {row.severity}
                    </span>
                  </td>
                  <td className="py-2 px-3">
                    <div className="font-mono text-pos-badge font-bold">{row.exception_type || row.action}</div>
                    <div className="text-pos-badge text-on-surface-variant">{row.entity_type}{row.entity_id ? ` · ${row.entity_id}` : ''}</div>
                  </td>
                  <td className="py-2 px-3">
                    <div className="font-bold">{row.actor_name}</div>
                    <div className="text-pos-badge text-on-surface-variant">{row.actor_role}</div>
                  </td>
                  <td className="py-2 px-3 text-on-surface-variant font-mono text-pos-badge">
                    {row.device_id || '—'}
                    {row.counter_name ? <div>{row.counter_name}</div> : null}
                  </td>
                  <td className="py-2 px-3 text-on-surface-variant text-pos-badge max-w-[360px]">
                    <details>
                      <summary className="cursor-pointer truncate" title={metadataPreview(row)}>
                        {metadataPreview(row)}
                      </summary>
                      <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-container-lowest p-2 text-[10px]">
{JSON.stringify({
  before: parseJson(row.before_json),
  after: parseJson(row.after_json),
  metadata: parseJson(row.metadata_json)
}, null, 2)}
                      </pre>
                    </details>
                  </td>
                </tr>
              ))}
              {exceptions.rows.length === 0 && (
                <tr><td colSpan={6} className="p-6 text-center text-on-surface-variant">Aucune exception pour ce filtre.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <Pager page={exceptions} total={exceptions.total} onPage={setExceptionOffset} />
      </section>

      <Modal
        isOpen={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title="Révoquer l’appareil"
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRevokeTarget(null)}
              className="min-h-[44px] px-3 rounded-xl bg-surface-container border border-surface-container-highest/60 text-xs font-bold"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={revokeBusy}
              onClick={() => void revokeDevice()}
              className="min-h-[44px] px-3 rounded-xl bg-error text-on-error text-xs font-bold disabled:opacity-50"
            >
              {revokeBusy ? 'Révocation…' : 'Révoquer'}
            </button>
          </div>
        }
      >
        <div className="space-y-2 text-xs">
          <p>
            Le jeton de <strong>{revokeTarget?.cashier_name}</strong> sur l’appareil{' '}
            <strong className="font-mono">{revokeTarget?.device_id}</strong> ne pourra plus être utilisé.
          </p>
          <p className="text-on-surface-variant">La caisse devra se reconnecter avec un PIN valide.</p>
        </div>
      </Modal>
    </div>
  );
};
