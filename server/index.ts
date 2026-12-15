import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { getDb } from './db/index.js';
import { cleanupExpiredSessions } from './services/sessionService.js';
import { productionV2Router } from './routes/productionV2.js';
import { customersRouter } from './routes/customers.js';
import { purchasesRouter, suppliersRouter } from './routes/suppliers.js';
import { containersRouter } from './routes/containers.js';
import { registerRouter } from './routes/register.js';
import { salesRouter, refundsRouter } from './routes/sales.js';
import { inventoryRouter } from './routes/inventory.js';
import { promotionsRouter } from './routes/promotions.js';
import { loyaltyRouter } from './routes/loyalty.js';
import { accountingRouter } from './routes/accounting.js';
import { syncRouter } from './routes/sync.js';
import { posRouter } from './routes/pos.js';
import { authRouter } from './routes/auth.js';
import { securityRouter } from './routes/security.js';
import { backupRouter } from './routes/backup.js';
import { hardwareRouter } from './routes/hardware.js';
import { categoriesRouter } from './routes/categories.js';
import { reportsRouter } from './routes/reports.js';
import { settingsRouter } from './routes/settings.js';
import { versionRouter } from './routes/version.js';
import { supportRouter } from './routes/support.js';
import { catalogV2Router } from './routes/catalogV2.js';
import { deliveryZonesRouter } from './routes/deliveryZones.js';
import { clientOrdersRouter } from './routes/clientOrders.js';
import { portalIngestRouter } from './routes/portalIngest.js';
import { bundlesRouter } from './routes/bundles.js';
import { withholdingRouter } from './routes/withholding.js';
import { commercialPaperRouter } from './routes/commercialPaper.js';
import { cashiersRouter } from './routes/cashiers.js';
import { taxRouter } from './routes/tax.js';
import { creditNotesRouter } from './routes/creditNotes.js';
import { purchaseReturnsRouter } from './routes/purchaseReturns.js';
import { exportsRouter } from './routes/exports.js';
import { fiscalRouter } from './routes/fiscal.js';
import { fiscalInvoicesRouter } from './routes/fiscalInvoices.js';
import { swaggerRouter } from './routes/swagger.js';
import { capabilitiesRouter } from './routes/capabilities.js';
import { importRouter } from './routes/import.js';
import { backupService } from './services/backupService.js';
import { apiHeaders, lockGuard, originGuard } from './middleware/apiSecurity.js';
import { requireWriteSession } from './middleware/apiAuth.js';
import { compressJson } from './middleware/compression.js';
import { precompressedStatic } from './middleware/precompressedStatic.js';
import { requireModule } from './middleware/moduleGuard.js';
import { optionalSession, requireAdmin, requireAdminForWrites } from './middleware/adminGuard.js';
import { ensureRecoveryCodeProvisioned } from './services/restoreRecoveryCode.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const app = express();
const PORT = process.env.PORT || 3000;

// T8: forwarded headers are honoured only when a trusted proxy is explicitly
// configured (TRUST_PROXY=hops|loopback|comma-separated addrs). PIN lockout
// identity never comes from IP headers — the shop backstop counter is
// identity-independent — and req.ip is only recorded on sessions.
if (process.env.TRUST_PROXY) {
  const trustProxy = process.env.TRUST_PROXY.trim();
  app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
}

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
  : [];
// Bundled Capacitor native client serves the UI from the app container, not
// from the server origin. This origin can only be sent by our signed app webview.
if (!allowedOrigins.includes('https://localhost')) allowedOrigins.push('https://localhost');

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(null, false);
    }
  }
}));

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // The SPA has no inline scripts (the theme bootstrap is /theme-boot.js);
  // styles are inline (Tailwind) and fonts come from Google Fonts. connect-src stays broad because the Android shell points
  // at a user-configured server origin (LAN or tailnet).
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https: http: ws: wss:",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'"
    ].join('; ')
  );
  next();
});

// A real shop database can exceed the normal API body cap. Restore is the only
// route that accepts a large base64 upload; give it its own limit before the
// global parser. (The route still authenticates with the master password.)
app.use('/api/backups/restore', express.json({ limit: '500mb' }));
app.use(express.json({ limit: '10mb' }));

// Initialize SQLite database schema
getDb();
try {
  // T34: while auth is unconfigured, provision the fresh-install restore
  // recovery code (0600 file beside the database; never logged itself).
  const configuredRow: any = getDb().prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get();
  if (configuredRow?.value !== 'true') {
    const provisioned = ensureRecoveryCodeProvisioned();
    if (provisioned.created) {
      console.log(`[restore] Recovery code provisioned at ${provisioned.path} (15 min validity; read it on the server to restore before first setup).`);
    }
  }
} catch (err) {
  console.error('[restore] Recovery code provisioning failed:', err);
}
try {
  cleanupExpiredSessions();
} catch {
  // A partially migrated database must still boot; the next request will
  // surface the real error if the session table is unusable.
}
if (process.env.NODE_ENV !== 'test') {
  backupService.startDailySchedule();
  const sessionCleanup = setInterval(() => {
    try {
      cleanupExpiredSessions();
    } catch {
      // best-effort housekeeping
    }
  }, 60 * 60 * 1000);
  sessionCleanup.unref?.();
}

// API-wide guards: no-store caching, cross-site write rejection, register lock
app.use('/api', compressJson, apiHeaders, originGuard(allowedOrigins), lockGuard, optionalSession, requireWriteSession);

// Swagger / OpenAPI documentation
app.use('/api-docs', requireAdmin, swaggerRouter);

// Routes
app.use('/api/auth', authRouter);
app.use('/api/security', securityRouter);
app.use('/api/backups', backupRouter);
app.use('/api/production', requireModule('manufacturing'), requireAdmin, productionV2Router);
app.use('/api/customers', customersRouter);
app.use('/api/suppliers', requireAdmin, suppliersRouter);
app.use('/api/purchases', requireAdmin, purchasesRouter);
app.use('/api/containers', requireModule('containers'), containersRouter);
app.use('/api/register', registerRouter);
app.use('/api/sales', salesRouter);
app.use('/api/refunds', refundsRouter);
app.use('/api/inventory', requireAdminForWrites, inventoryRouter);
app.use('/api/accounting', requireModule('management_reporting'), requireAdmin, accountingRouter);
app.use('/api/sync', syncRouter);
app.use('/api/pos', posRouter);
app.use('/api/hardware', hardwareRouter);
app.use('/api/categories', requireAdminForWrites, categoriesRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/version', versionRouter);
app.use('/api/support', supportRouter);
app.use('/api/catalog-v2', catalogV2Router);
app.use('/api/delivery-zones', requireModule('online_ordering'), deliveryZonesRouter);
app.use('/api/orders', requireModule('online_ordering'), clientOrdersRouter);
app.use('/api/portal', requireModule('online_ordering'), portalIngestRouter);
app.use('/api/bundles', requireAdminForWrites, bundlesRouter);
app.use('/api/withholding', requireModule('tej_withholding'), withholdingRouter);
app.use('/api/commercial-paper', requireModule('commercial_paper'), requireAdmin, commercialPaperRouter);
app.use('/api/cashiers', cashiersRouter);
app.use('/api/promotions', promotionsRouter);
app.use('/api/loyalty', loyaltyRouter);
app.use('/api/tax', taxRouter);
app.use('/api/credit-notes', creditNotesRouter);
app.use('/api/purchase-returns', purchaseReturnsRouter);
app.use('/api/exports', exportsRouter);
app.use('/api/fiscal', fiscalRouter);
app.use('/api/fiscal-invoices', fiscalInvoicesRouter);
app.use('/api/capabilities', capabilitiesRouter);
app.use('/api/import', importRouter);

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// Readiness probe for monitoring/launchers: DB reachable and writable, backups
// fresh enough, disk not critically low. No host paths or filesystem details.
app.get('/api/health/ready', (req, res) => {
  const checks: Record<string, string> = {};
  let critical = false;

  try {
    const db = getDb();
    const integrity = db.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;
    if (integrity?.quick_check !== 'ok') {
      throw new Error('Échec du contrôle d’intégrité SQLite (quick_check)');
    }
    // A read-only or full database can still answer SELECT 1. Probe an actual
    // write transaction without changing data (the key never exists).
    db.prepare("UPDATE settings SET value = value WHERE key = '__health_write_probe__'").run();
    const dbPath = process.env.DATABASE_PATH || path.join(process.cwd(), 'data/erp.sqlite');
    if (dbPath !== ':memory:') {
      fs.accessSync(path.dirname(dbPath), fs.constants.W_OK);
    }
    checks.db = 'ok';
  } catch {
    checks.db = 'down';
    critical = true;
  }

  try {
    const backups = backupService.listBackups();
    if (backups.length === 0) {
      checks.backups = 'missing';
    } else {
      const ageHours = (Date.now() - new Date(backups[0].created_at).getTime()) / 3_600_000;
      checks.backups = ageHours <= 48 ? 'ok' : 'stale';
    }
  } catch {
    checks.backups = 'error';
  }

  try {
    const settingsDb = getDb();
    const externalPathRow: any = settingsDb
      .prepare("SELECT value FROM settings WHERE key = 'external_backup_path'")
      .get();
    const target = String(externalPathRow?.value || '').trim();
    if (!target) {
      checks.external_backup = 'disabled';
    } else {
      const status = backupService.getExternalBackupStatus(target);
      if (!status.accessible || status.integrity_ok === false) {
        checks.external_backup = 'error';
      } else if (status.newest_age_hours === null) {
        checks.external_backup = 'missing';
      } else {
        checks.external_backup = status.newest_age_hours <= 48 ? 'ok' : 'stale';
      }
    }
  } catch {
    checks.external_backup = 'error';
  }

  try {
    const dbPath = process.env.DATABASE_PATH || path.join(process.cwd(), 'data/erp.sqlite');
    if (typeof (fs as any).statfsSync === 'function' && dbPath !== ':memory:') {
      const stats: any = (fs as any).statfsSync(path.dirname(dbPath));
      const total = Number(stats.blocks) * Number(stats.bsize);
      const free = Number(stats.bavail) * Number(stats.bsize);
      const percentFree = total > 0 ? (free / total) * 100 : 100;
      checks.disk = percentFree < 2 ? 'critical' : percentFree < 10 ? 'low' : 'ok';
      if (checks.disk === 'critical') critical = true;
    } else {
      checks.disk = 'unknown';
    }
  } catch {
    checks.disk = 'unknown';
  }

  const degraded = Object.values(checks).some(value => !['ok', 'unknown', 'disabled'].includes(value));
  res.status(critical ? 503 : 200).json({
    status: critical ? 'down' : degraded ? 'degraded' : 'ok',
    checks,
    time: new Date().toISOString()
  });
});

// Fallback for unhandled /api routes
app.all('/api/*', (req, res) => {
  res.status(404).json({ error: `Route introuvable : ${req.method} ${req.path}` });
});

// Serve frontend static build if available.
// sw.js and index.html must never be cached: a stale copy would pin an old
// offline shell or an old service worker after a new deploy.
const distPath = path.join(__dirname, '../dist');
if (fs.existsSync(distPath)) {
  app.use(precompressedStatic(distPath));
  app.use(express.static(distPath, {
    setHeaders: (res, filePath) => {
      const base = path.basename(filePath);
      if (base === 'sw.js' || base === 'index.html' || base.endsWith('.webmanifest')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    }
  }));
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    }
  });
}

// Global Express error handler
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('[Unhandled Server Error]', err);
  const status = Number(err.status) || 500;
  let message = err.message || 'Une erreur interne est survenue';
  if (status >= 500 || /SQLITE|constraint failed|syntax error|no such table/i.test(message)) {
    message = 'Une erreur interne est survenue. Veuillez réessayer.';
  }
  res.status(status).json({
    error: message
  });
});

// Start server if executed directly (default: loopback only;
// set HOST=0.0.0.0 plus a firewall rule to expose on LAN/VPN).
const HOST = process.env.HOST || '127.0.0.1';
if (process.env.NODE_ENV !== 'test') {
  const server = app.listen(Number(PORT), HOST, () => {
    console.log(`[ERP] Server running on http://${HOST}:${PORT} (bound to ${HOST})`);
  });

  const shutdown = (signal: string) => {
    console.log(`[ERP] ${signal} received, closing HTTP server and SQLite.`);
    const force = setTimeout(() => {
      console.error('[ERP] Forced shutdown after 10s.');
      process.exit(1);
    }, 10_000);
    force.unref?.();
    server.close(() => {
      try {
        getDb().close();
      } catch (err) {
        console.error('[ERP] Failed to close SQLite cleanly:', err);
      }
      clearTimeout(force);
      process.exit(0);
    });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

export default app;
