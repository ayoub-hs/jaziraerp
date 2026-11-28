import { Router, Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { requireSession } from '../middleware/adminGuard.js';
import {
  listOpenSessionSummaries,
  listPosContainerTypes,
  listPosCustomers
} from '../services/posBootstrapService.js';
import { listPosCatalogueSnapshot } from '../services/posCatalogueService.js';

export const posRouter = Router();

posRouter.use(requireSession);

/**
 * One authenticated POS bootstrap. It replaces the two full catalogue pulls
 * (`/api/catalog-v2/bootstrap` + `/api/sync/pull`) with a single redacted DTO.
 * Cost, supplier, expected-cash and blind-count fields are never included.
 */
posRouter.get('/bootstrap', (_req: Request, res: Response) => {
  const db = getDb();
  res.json({
    products: listPosCatalogueSnapshot(db),
    customers: listPosCustomers(db),
    container_types: listPosContainerTypes(db),
    open_sessions: listOpenSessionSummaries(db),
    server_time: new Date().toISOString()
  });
});
