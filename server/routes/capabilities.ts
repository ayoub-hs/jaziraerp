import { Router, type Request, type Response } from 'express';
import { requireAdmin, requireSession } from '../middleware/adminGuard.js';
import {
  getCapabilityHealth,
  getCapabilitySnapshot,
  getCapabilityUsage,
  getPosProfileManifest
} from '../services/capabilityService.js';

export const capabilitiesRouter = Router();

capabilitiesRouter.use(requireSession);

// GET /api/capabilities - resolved capabilities for the current session.
capabilitiesRouter.get('/', (req: Request, res: Response) => {
  const snapshot = getCapabilitySnapshot();
  res.json({
    ...snapshot,
    flag_definitions: getPosProfileManifest(),
    role: req.auth?.role || null
  });
});

// GET /api/capabilities/usage - counts shown before disabling a capability.
capabilitiesRouter.get('/usage', requireAdmin, (_req: Request, res: Response) => {
  res.json({ rows: getCapabilityUsage() });
});

// GET /api/capabilities/health - configuration health used by the setup hub.
capabilitiesRouter.get('/health', requireAdmin, (_req: Request, res: Response) => {
  res.json(getCapabilityHealth());
});
