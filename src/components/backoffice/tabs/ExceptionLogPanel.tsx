import React, { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { formatDateTime } from '../../../utils/formatters.js';

interface Paged<T> {
  rows: T[];
  total: number;
  limit: number;
  offset: number;
  types?: Array<{ exception_type: string; count: number }>;
}

interface ExceptionRow {
  id: string;
  at: string;
  actor_name: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata_json: string | null;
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

function parseJson(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function csvCell(value: unknown): string {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

/**
 * Read-only projection of `audit_log`. Shared by the Security tab and the
 * manager-facing EXCEPTIONS tab; there is no second exception store and no
 * edit/delete action.
 */
export const ExceptionLogPanel: React.FC = () => {
  const [exceptions, setExceptions] = useState<Paged<ExceptionRow>>(EMPTY_PAGE);
  const [offset, setOffset] = useState(0);
  const [severity, setSeverity] = useState('');
  const [exceptionType, setExceptionType] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setOffset(0);
  }, [severity, search, exceptionType]);

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(offset)
      });
      if (severity) params.set('severity', severity);
      if (exceptionType) params.set('exception_type', exceptionType);
      if (search.trim()) params.set('search', search.trim());
      fetch(`/api/security/exceptions?${params.toString()}`)
        .then(res => res.json())
        .then(data => {
          if (!alive) return;
          setExceptions(data);
          setError(null);
        })
        .catch((err: any) => {
          if (alive) setError(err?.message || 'Journal des exceptions indisponible.');
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [offset, severity, search, exceptionType]);

  const severityTone = (value: ExceptionRow['severity']): string =>
    value === 'CRITICAL'
      ? 'bg-error/15 text-error border-error/30'
      : value === 'WARNING'
        ? 'bg-warning/15 text-warning border-warning/30'
        : 'bg-info/15 text-info border-info/30';

  const metadataPreview = (row: ExceptionRow): string => {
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
    const blob = new Blob([[header.join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `exceptions-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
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
            value={severity}
            onChange={event => setSeverity(event.target.value)}
            className="min-h-[36px] px-2 rounded-lg bg-surface-container border border-surface-container-highest/60 text-xs"
          >
            <option value="">Toutes les sévérités</option>
            <option value="WARNING">Avertissement</option>
            <option value="CRITICAL">Critique</option>
            <option value="INFO">Info</option>
          </select>
          <select
            aria-label="Filtrer par type d'exception"
            value={exceptionType}
            onChange={event => setExceptionType(event.target.value)}
            className="min-h-[36px] px-2 rounded-lg bg-surface-container border border-surface-container-highest/60 text-xs"
          >
            <option value="">Tous les types</option>
            {(exceptions.types || []).map(row => (
              <option key={row.exception_type} value={row.exception_type}>
                {row.exception_type} ({row.count})
              </option>
            ))}
          </select>
          <input
            aria-label="Rechercher dans les exceptions"
            value={search}
            onChange={event => setSearch(event.target.value)}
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
      {error && (
        <p role="alert" className="px-4 py-2 text-xs font-bold text-error border-b border-error/20 bg-error/10">{error}</p>
      )}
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
      <Pager page={exceptions} total={exceptions.total} onPage={setOffset} />
    </section>
  );
};
