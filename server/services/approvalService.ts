import crypto from 'crypto';
import type { ApproverRole } from '../../shared/roles.js';
import type { ApprovalReason } from '../../shared/approvalReasons.js';

/**
 * Operational approval scopes. Every scope can be approved by an ADMIN or a
 * MANAGER; master/security/settings changes never go through this flow and
 * stay behind `requireAdmin`.
 */
export type ApprovalScope =
  | 'PRICE_OVERRIDE'
  | 'DISCOUNT'
  | 'REFUND_OVER_CASH'
  | 'REFUND_NO_RECEIPT'
  | 'VOID'
  | 'NO_SALE'
  | 'CREDIT_OVERRIDE'
  | 'STOCK_ADJUST'
  | 'EMPLOYEE_PURCHASE'
  | 'PRICE_FLOOR'
  | 'CASH_OUT'
  | 'WALLET_TOPUP'
  | 'OFFLINE_SALE_CORRECTION';

export interface ApprovalScopeDefinition {
  scope: ApprovalScope;
  label: string;
  /** Only ADMIN may issue this scope. Reserved for future security actions. */
  adminOnly: boolean;
}

export const APPROVAL_SCOPE_DEFINITIONS: readonly ApprovalScopeDefinition[] = [
  { scope: 'PRICE_OVERRIDE', label: 'Modification de prix', adminOnly: false },
  { scope: 'DISCOUNT', label: 'Remise', adminOnly: false },
  { scope: 'REFUND_OVER_CASH', label: 'Remboursement au-delà des espèces', adminOnly: false },
  { scope: 'REFUND_NO_RECEIPT', label: 'Remboursement sans ticket', adminOnly: false },
  { scope: 'VOID', label: 'Annulation', adminOnly: false },
  { scope: 'NO_SALE', label: 'Ouverture de tiroir sans vente', adminOnly: false },
  { scope: 'CREDIT_OVERRIDE', label: 'Dépassement de plafond de crédit', adminOnly: false },
  { scope: 'STOCK_ADJUST', label: 'Ajustement de stock', adminOnly: false },
  { scope: 'EMPLOYEE_PURCHASE', label: 'Achat salarié', adminOnly: false },
  { scope: 'PRICE_FLOOR', label: 'Prix plancher', adminOnly: false },
  { scope: 'CASH_OUT', label: 'Sortie de caisse au-dessus du seuil', adminOnly: false },
  { scope: 'WALLET_TOPUP', label: 'Recharge portefeuille sans espèces', adminOnly: false },
  { scope: 'OFFLINE_SALE_CORRECTION', label: 'Correction d’une vente hors-ligne refusée', adminOnly: false }
];

/** Binds a correction grant to the rejected temp id and its replacement request id. */
export function offlineCorrectionEntityHash(tempClientId: string, newClientRequestId: string): string {
  return crypto
    .createHash('sha256')
    .update(`offline-correction:${tempClientId}:${newClientRequestId}`)
    .digest('hex');
}

export const APPROVAL_SCOPES: readonly ApprovalScope[] =
  APPROVAL_SCOPE_DEFINITIONS.map(definition => definition.scope);

export function isApprovalScope(value: unknown): value is ApprovalScope {
  return APPROVAL_SCOPES.includes(String(value || '').toUpperCase() as ApprovalScope);
}

export function approvalScopeDefinition(scope: string): ApprovalScopeDefinition | undefined {
  return APPROVAL_SCOPE_DEFINITIONS.find(
    definition => definition.scope === String(scope || '').toUpperCase()
  );
}

/** ADMIN may issue every scope; MANAGER only the operational ones. */
export function canRoleApproveScope(role: ApproverRole, scope: ApprovalScope): boolean {
  const definition = approvalScopeDefinition(scope);
  if (!definition) return false;
  return role === 'ADMIN' || !definition.adminOnly;
}

export class ApprovalError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.name = 'ApprovalError';
    this.status = status;
    this.code = code;
  }
}

export interface ApprovalGrant {
  id: string;
  scope: ApprovalScope;
  session_id: string | null;
  cashier_id: string | null;
  approver_id: string;
  approver_name: string;
  approver_role: ApproverRole;
  entity_hash: string | null;
  reason_code: ApprovalReason | null;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface CreateApprovalGrantInput {
  scope: ApprovalScope;
  entityHash: string;
  sessionId?: string | null;
  cashierId?: string | null;
  approverId: string;
  approverName: string;
  approverRole: ApproverRole;
  reasonCode?: ApprovalReason | null;
}

export interface ConsumeApprovalGrantInput {
  token: string;
  scopes: readonly ApprovalScope[];
  entityHash: string;
  cashierId?: string | null;
}

const TTL_MS = 120_000;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Issues a single-use approval token. The secret is verified by the caller;
 * this service never creates an auth session and never stores the raw token.
 */
export function createApprovalGrant(db: any, input: CreateApprovalGrantInput): {
  approval_token: string;
  expires_at: string;
  approver_name: string;
  approver_role: string;
  reason_code: ApprovalReason | null;
  approval_id: string;
} {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + TTL_MS).toISOString();
  const id = crypto.randomUUID();

  db.prepare(`
    INSERT INTO approval_grants (
      id, token_hash, scope, session_id, cashier_id,
      approver_id, approver_name, approver_role, entity_hash,
      reason_code, expires_at, used_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(
    id,
    hashToken(token),
    input.scope,
    input.sessionId ?? null,
    input.cashierId ?? null,
    input.approverId,
    input.approverName,
    input.approverRole,
    input.entityHash,
    input.reasonCode ?? null,
    expiresAt,
    now
  );

  return {
    approval_token: token,
    expires_at: expiresAt,
    approver_name: input.approverName,
    approver_role: input.approverRole,
    reason_code: input.reasonCode ?? null,
    approval_id: id
  };
}

/**
 * Validates and burns a grant. Call this inside the transaction that writes the
 * approved sale/refund so an aborted write leaves the grant unused.
 */
export function consumeApprovalGrant(db: any, input: ConsumeApprovalGrantInput): ApprovalGrant {
  const token = String(input.token || '').trim();
  if (!/^[a-f0-9]{64}$/.test(token)) {
    throw new ApprovalError(403, 'Jeton d’approbation invalide.', 'APPROVAL_TOKEN_INVALID');
  }

  const row = db
    .prepare('SELECT * FROM approval_grants WHERE token_hash = ?')
    .get(hashToken(token)) as ApprovalGrant | undefined;
  if (!row) {
    throw new ApprovalError(403, 'Jeton d’approbation invalide.', 'APPROVAL_TOKEN_INVALID');
  }
  if (row.used_at) {
    throw new ApprovalError(403, 'Ce jeton d’approbation a déjà été utilisé.', 'APPROVAL_TOKEN_USED');
  }
  if (Date.parse(row.expires_at) <= Date.now()) {
    throw new ApprovalError(403, 'Ce jeton d’approbation a expiré.', 'APPROVAL_TOKEN_EXPIRED');
  }
  if (!input.scopes.includes(row.scope)) {
    throw new ApprovalError(403, 'Ce jeton ne couvre pas cette action.', 'APPROVAL_SCOPE_MISMATCH');
  }
  if (!row.entity_hash || row.entity_hash !== input.entityHash) {
    throw new ApprovalError(
      403,
      'Ce jeton d’approbation ne correspond pas à cette vente.',
      'APPROVAL_ENTITY_MISMATCH'
    );
  }
  if (row.cashier_id && input.cashierId && row.cashier_id !== input.cashierId) {
    throw new ApprovalError(
      403,
      'Ce jeton d’approbation appartient à un autre caissier.',
      'APPROVAL_CASHIER_MISMATCH'
    );
  }

  const now = new Date().toISOString();
  const updated = db
    .prepare('UPDATE approval_grants SET used_at = ? WHERE id = ? AND used_at IS NULL')
    .run(now, row.id);
  if (Number(updated.changes) !== 1) {
    throw new ApprovalError(403, 'Ce jeton d’approbation a déjà été utilisé.', 'APPROVAL_TOKEN_USED');
  }

  return { ...row, used_at: now };
}
