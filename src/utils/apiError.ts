export interface ApiErrorInfo {
  status: number;
  code?: string;
  message: string;
}

/**
 * Reads a JSON API error without throwing. Callers get the server's French
 * message and the machine-readable code (MODULE_DISABLED, AUTH_REQUIRED, ...).
 */
export async function readApiError(
  res: Response,
  fallback: string
): Promise<ApiErrorInfo> {
  const body = await res.json().catch(() => null);
  return {
    status: res.status,
    code: typeof body?.code === 'string' ? body.code : undefined,
    message: typeof body?.error === 'string' && body.error.trim() ? body.error : fallback
  };
}

export function describeApiError(error: ApiErrorInfo, fallback: string): string {
  switch (error.code) {
    case 'MODULE_DISABLED':
      return `${error.message || 'Module désactivé.'} Activez-le dans Paramètres → Modules.`;
    case 'ADMIN_REQUIRED':
      return 'Cette action nécessite une session administrateur.';
    case 'AUTH_REQUIRED':
      return 'Votre session a expiré. Reconnectez-vous.';
    case 'FISCAL_PERIOD_LOCKED':
      return error.message || 'La période fiscale est clôturée.';
    default:
      return error.message || fallback;
  }
}
