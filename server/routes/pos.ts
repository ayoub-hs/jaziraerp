import { Router, Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { requireSession } from '../middleware/adminGuard.js';
import {
  listOpenSessionSummaries,
  listPosContainerTypes,
  listPosCustomers
} from '../services/posBootstrapService.js';
import { listPosCatalogueSnapshot, listPosCataloguePage } from '../services/posCatalogueService.js';
import { resolveActiveLocationId } from '../services/stockLedgerService.js';

export const posRouter = Router();

posRouter.use(requireSession);

/**
 * One authenticated POS bootstrap. It replaces the two full catalogue pulls
 * (`/api/catalog-v2/bootstrap` + `/api/sync/pull`) with a single redacted DTO.
 * Cost, supplier, expected-cash and blind-count fields are never included.
 */
posRouter.get('/bootstrap', (req: Request, res: Response) => {
  const db = getDb();
  const locationId = resolveActiveLocationId(db, req.query.location_id);
  res.json({
    location_id: locationId,
    products: listPosCatalogueSnapshot(db, locationId),
    customers: listPosCustomers(db),
    container_types: listPosContainerTypes(db),
    open_sessions: listOpenSessionSummaries(db),
    server_time: new Date().toISOString()
  });
});

/**
 * Keyset-paginated online catalogue search. The POS keeps its full offline
 * mirror; this endpoint lets a large catalogue be searched without filtering
 * every local row and gives back-office/price-check a bounded page.
 */
posRouter.get('/catalogue', (req: Request, res: Response) => {
  const rawLimit = Number(req.query.limit);
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.trunc(rawLimit))) : 50;
  const search = String(req.query.search || '').trim().slice(0, 120);
  const category = String(req.query.category || '').trim().slice(0, 80);
  const cursor = req.query.cursor ? String(req.query.cursor) : null;
  const db = getDb();

  try {
    const page = listPosCataloguePage(db, {
      limit,
      search: search || undefined,
      category: category || undefined,
      cursor,
      locationId: resolveActiveLocationId(db, req.query.location_id)
    });
    res.json({ version: 1, ...page, limit });
  } catch (err: any) {
    if (String(err?.message || '').includes('Curseur')) {
      res.status(400).json({
        error: 'Curseur de pagination invalide.',
        code: 'INVALID_CURSOR'
      });
      return;
    }
    throw err;
  }
});
