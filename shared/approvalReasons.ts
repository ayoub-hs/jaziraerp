export const APPROVAL_REASONS = [
  'PRICE_MATCH',
  'CUSTOMER_GESTURE',
  'DAMAGED',
  'LOYALTY',
  'EMPLOYEE',
  'OTHER'
] as const;

export type ApprovalReason = (typeof APPROVAL_REASONS)[number];

export const APPROVAL_REASON_LABELS: Readonly<Record<ApprovalReason, string>> = {
  PRICE_MATCH: 'Alignement prix concurrent',
  CUSTOMER_GESTURE: 'Geste commercial',
  DAMAGED: 'Article endommagé / défaut',
  LOYALTY: 'Client fidèle',
  EMPLOYEE: 'Achat salarié',
  OTHER: 'Autre motif'
};

export function isApprovalReason(value: unknown): value is ApprovalReason {
  return APPROVAL_REASONS.includes(String(value || '').toUpperCase() as ApprovalReason);
}

export function normalizeApprovalReason(value: unknown): ApprovalReason {
  const normalized = String(value || '').trim().toUpperCase();
  return isApprovalReason(normalized) ? normalized : 'OTHER';
}

export function approvalReasonLabel(value: unknown): string {
  return APPROVAL_REASON_LABELS[normalizeApprovalReason(value)];
}
