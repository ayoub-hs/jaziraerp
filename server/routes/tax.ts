import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/index.js';
import { requireAdmin } from '../middleware/adminGuard.js';
import { actorFromContext, writeAudit } from '../services/auditLog.js';
import { businessDateISO } from '../utils/businessDate.js';
import {
  getDefaultTaxProfileId,
  getTaxComponent,
  getTaxProfile,
  listTaxComponents,
  listTaxProfiles,
  resolveSaleTaxProfile,
  TaxCalculationError,
  type TaxAppliesTo,
  type TaxBase,
  type TaxCalcType,
  type TaxComponent,
  type TaxKind
} from '../services/taxService.js';

export const taxRouter = Router();

// Public, read-only rate catalogue for the POS cart preview. It contains no
// customer data and no write surface; everything below is ADMIN-only.
taxRouter.get('/catalog', (_req: Request, res: Response) => {
  try {
    const db = getDb();
    const profiles = listTaxProfiles(db, { appliesTo: 'SALE', activeOnly: true }).map(
      profile => ({
        id: profile.id,
        code: profile.code,
        label: profile.label,
        applies_to: profile.applies_to,
        active: profile.active,
        components: profile.components.map(component => ({
          id: component.id,
          code: component.code,
          label: component.label,
          kind: component.kind,
          calc_type: component.calc_type,
          rate: component.rate,
          fixed_amount: component.fixed_amount,
          base: component.base,
          price_includes: component.price_includes,
          in_vat_base: component.in_vat_base,
          active: component.active,
          effective_from: component.effective_from,
          effective_to: component.effective_to
        }))
      })
    );
    res.json({
      default_sale_tax_profile_id: getDefaultTaxProfileId(db, 'SALE'),
      profiles
    });
  } catch (err: any) {
    fail(res, 500, err.message || 'Erreur lors de la lecture du catalogue fiscal.');
  }
});

// Tax configuration can change what customers are charged and what is filed.
// It is never a cashier surface.
taxRouter.use(requireAdmin);

const KINDS: TaxKind[] = [
  'VAT',
  'FODEC',
  'EXCISE',
  'TIMBRE',
  'WITHHOLDING',
  'VAT_RETENTION'
];
const CALC_TYPES: TaxCalcType[] = ['PERCENT', 'FIXED'];
const BASES: TaxBase[] = ['LINE_NET', 'LINE_GROSS', 'DOCUMENT_NET'];
const APPLIES: TaxAppliesTo[] = ['SALE', 'PURCHASE', 'BOTH'];
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_]{1,31}$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function auditTax(
  req: Request,
  action: string,
  entityType: string,
  entityId: string,
  before: unknown,
  after: unknown
): void {
  try {
    writeAudit(getDb(), actorFromContext(req.auth), {
      action,
      entity_type: entityType,
      entity_id: entityId,
      before,
      after
    });
  } catch (err) {
    console.error('[tax:audit]', err);
  }
}

function fail(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

function dayBefore(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function text(value: unknown, field: string, max: number, required = false): string | null {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`${field} est obligatoire.`);
    return null;
  }
  const str = String(value).trim();
  if (required && str.length === 0) throw new Error(`${field} est obligatoire.`);
  if (str.length > max) throw new Error(`${field} dépasse ${max} caractères.`);
  return str;
}

function flag(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (value === true || value === 1 || value === '1') return 1;
  if (value === false || value === 0 || value === '0') return 0;
  throw new Error(`${field} doit être 0 ou 1.`);
}

function optionalDay(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  const str = String(value).trim();
  if (!DAY_PATTERN.test(str)) throw new Error(`${field} doit être au format AAAA-MM-JJ.`);
  return str;
}

interface ComponentInput {
  code: string;
  label: string;
  kind: TaxKind;
  calc_type: TaxCalcType;
  rate: number | null;
  fixed_amount: number | null;
  base: TaxBase;
  price_includes: number;
  in_vat_base: number;
  recoverable: number;
  applies_to: TaxAppliesTo;
  legal_reference: string | null;
  verification_status: 'DRAFT' | 'VERIFIED';
  verified_by: string | null;
  verified_at: string | null;
  effective_from: string | null;
  effective_to: string | null;
  active: number;
  notes: string | null;
}

function normalizeComponent(input: any, existing?: TaxComponent): ComponentInput {
  const code = String(input.code ?? existing?.code ?? '').trim().toUpperCase();
  if (!CODE_PATTERN.test(code)) {
    throw new Error('Le code doit comporter 2 à 32 caractères A-Z, 0-9 ou _.');
  }

  const label = text(input.label ?? existing?.label, 'Le libellé', 80, true) as string;

  const kind = String(input.kind ?? existing?.kind ?? 'VAT').trim().toUpperCase() as TaxKind;
  if (!KINDS.includes(kind)) {
    throw new Error(`Type de taxe invalide: ${kind}.`);
  }

  const calcType = String(
    input.calc_type ?? existing?.calc_type ?? 'PERCENT'
  ).trim().toUpperCase() as TaxCalcType;
  if (!CALC_TYPES.includes(calcType)) {
    throw new Error('Le mode de calcul doit être PERCENT ou FIXED.');
  }

  let rate: number | null = null;
  let fixed: number | null = null;
  if (calcType === 'PERCENT') {
    const rawRate = input.rate !== undefined ? input.rate : existing?.rate;
    if (rawRate === null || rawRate === undefined || rawRate === '') {
      throw new Error('Le taux est obligatoire pour un calcul en pourcentage.');
    }
    rate = Number(rawRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      throw new Error('Le taux doit être un nombre entre 0 et 100.');
    }
  } else {
    const rawFixed =
      input.fixed_amount !== undefined ? input.fixed_amount : existing?.fixed_amount;
    if (rawFixed === null || rawFixed === undefined || rawFixed === '') {
      throw new Error('Le montant fixe est obligatoire pour un calcul à montant fixe.');
    }
    fixed = Number(rawFixed);
    if (!Number.isFinite(fixed) || fixed < 0) {
      throw new Error('Le montant fixe doit être un nombre positif ou nul.');
    }
    const scaledFixed = Number(fixed) * 1000;
    const nudge = Number.EPSILON * Math.max(1, Math.abs(scaledFixed));
    fixed = Math.round(scaledFixed + nudge) / 1000;
  }

  const defaultBase = calcType === 'FIXED' ? 'DOCUMENT_NET' : 'LINE_NET';
  const base = String(input.base ?? existing?.base ?? defaultBase).trim().toUpperCase() as TaxBase;
  if (!BASES.includes(base)) {
    throw new Error(`Base de calcul invalide: ${base}.`);
  }

  const appliesTo = String(
    input.applies_to ?? existing?.applies_to ?? 'BOTH'
  ).trim().toUpperCase() as TaxAppliesTo;
  if (!APPLIES.includes(appliesTo)) {
    throw new Error('La portée doit être SALE, PURCHASE ou BOTH.');
  }

  const status = String(
    input.verification_status ?? existing?.verification_status ?? 'DRAFT'
  ).trim().toUpperCase();
  if (status !== 'DRAFT' && status !== 'VERIFIED') {
    throw new Error('Le statut de vérification doit être DRAFT ou VERIFIED.');
  }

  const legalReference = text(
    input.legal_reference ?? existing?.legal_reference,
    'La référence légale',
    300
  );
  let verifiedBy = text(
    input.verified_by ?? existing?.verified_by,
    'Le vérificateur',
    120
  );
  let verifiedAt = text(
    input.verified_at ?? existing?.verified_at,
    'La date de vérification',
    40
  );

  if (status === 'VERIFIED') {
    if (!legalReference || !verifiedBy || !verifiedAt) {
      throw new Error(
        'Un taux VERIFIED exige une référence légale, le nom du vérificateur et la date de vérification.'
      );
    }
  } else {
    // Never leave stale sign-off material on a value that was reopened.
    verifiedBy = null;
    verifiedAt = null;
  }

  const effectiveFrom = optionalDay(
    input.effective_from !== undefined ? input.effective_from : existing?.effective_from,
    'La date de début'
  );
  const effectiveTo = optionalDay(
    input.effective_to !== undefined ? input.effective_to : existing?.effective_to,
    'La date de fin'
  );
  if (effectiveFrom && effectiveTo && effectiveFrom > effectiveTo) {
    throw new Error('La date de début doit précéder la date de fin.');
  }

  return {
    code,
    label,
    kind,
    calc_type: calcType,
    rate,
    fixed_amount: fixed,
    base,
    price_includes: flag(
      input.price_includes,
      'price_includes',
      existing?.price_includes ?? 0
    ),
    in_vat_base: flag(input.in_vat_base, 'in_vat_base', existing?.in_vat_base ?? 0),
    recoverable: flag(input.recoverable, 'recoverable', existing?.recoverable ?? 1),
    applies_to: appliesTo,
    legal_reference: legalReference,
    verification_status: status,
    verified_by: verifiedBy,
    verified_at: verifiedAt,
    effective_from: effectiveFrom,
    effective_to: effectiveTo,
    active: flag(input.active, 'active', existing?.active ?? 1),
    notes: text(input.notes ?? existing?.notes, 'Les notes', 500)
  };
}

// GET /api/tax/components
taxRouter.get('/components', (req: Request, res: Response) => {
  try {
    const activeOnly = req.query.active === '1';
    const appliesTo =
      req.query.applies_to === 'SALE' || req.query.applies_to === 'PURCHASE'
        ? req.query.applies_to
        : undefined;
    const db = getDb();
    const components = listTaxComponents(db, { activeOnly, appliesTo });
    const usage: any[] = db.prepare(`
      SELECT component_id, COUNT(*) as count
      FROM tax_profile_components
      GROUP BY component_id
    `).all();
    const usageMap = new Map(usage.map(row => [row.component_id, Number(row.count)]));
    res.json(
      components.map(component => ({
        ...component,
        profile_count: usageMap.get(component.id) || 0
      }))
    );
  } catch (err: any) {
    fail(res, 500, err.message || 'Erreur lors de la lecture des taxes.');
  }
});

// POST /api/tax/components
taxRouter.post('/components', (req: Request, res: Response) => {
  try {
    const input = normalizeComponent(req.body || {});
    const db = getDb();
    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    db.prepare(`
      INSERT INTO tax_components (
        id, code, label, kind, calc_type, rate, fixed_amount, base,
        price_includes, in_vat_base, recoverable, applies_to,
        legal_reference, verification_status, verified_by, verified_at,
        effective_from, effective_to, active, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.code,
      input.label,
      input.kind,
      input.calc_type,
      input.rate,
      input.fixed_amount,
      input.base,
      input.price_includes,
      input.in_vat_base,
      input.recoverable,
      input.applies_to,
      input.legal_reference,
      input.verification_status,
      input.verified_by,
      input.verified_at,
      input.effective_from,
      input.effective_to,
      input.active,
      input.notes,
      now,
      now
    );

    const created = getTaxComponent(db, id);
    auditTax(req, 'TAX_COMPONENT_CREATED', 'TAX_COMPONENT', id, null, created);
    res.status(201).json(created);
  } catch (err: any) {
    const status = err?.code === 'SQLITE_CONSTRAINT_UNIQUE' ? 409 : 400;
    fail(res, status, err.message || 'Erreur lors de la création de la taxe.');
  }
});

// PUT /api/tax/components/:id
taxRouter.put('/components/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing = getTaxComponent(db, req.params.id);
    if (!existing) {
      fail(res, 404, 'Taxe introuvable.');
      return;
    }

    const input = normalizeComponent(req.body || {}, existing);
    const now = new Date().toISOString();

    // T3: once a component is referenced by a profile, an economic change
    // (rate, base, calculation, flags, active) must not rewrite history.
    // A new dated version takes over the memberships and the old version is
    // closed the day before, so a sale dated before the change still
    // recomputes with the old rate. An explicit new effective_from in the
    // payload sets the version start; otherwise the change starts today.
    // A start at/before the current version's start is a same-window
    // correction and keeps the in-place path below (audited before/after).
    const ECONOMIC_FIELDS = [
      'kind', 'calc_type', 'rate', 'fixed_amount', 'base',
      'price_includes', 'in_vat_base', 'recoverable', 'applies_to', 'active'
    ] as const;
    const economicChanged = ECONOMIC_FIELDS.some(field => {
      const before: any = (existing as any)[field];
      const after: any = (input as any)[field];
      if (before === null || before === undefined || after === null || after === undefined) {
        return !(before == null && after == null);
      }
      return String(before) !== String(after);
    });
    const memberships: any[] = db.prepare(
      'SELECT profile_id, sort_order FROM tax_profile_components WHERE component_id = ?'
    ).all(existing.id);
    let versionFrom = businessDateISO();
    if (req.body?.effective_from !== undefined) {
      const submittedFrom = optionalDay(req.body.effective_from, 'La date de début');
      if (submittedFrom !== existing.effective_from) {
        versionFrom = submittedFrom ?? businessDateISO();
      }
    }
    if (economicChanged && memberships.length > 0 && versionFrom > (existing.effective_from ?? '')) {
      const wantedOldTo = dayBefore(versionFrom);
      const oldTo = existing.effective_to && existing.effective_to < wantedOldTo
        ? existing.effective_to
        : wantedOldTo;
      const baseCode = input.code.replace(/_V\d+$/, '');
      let versionNumber = 2;
      let versionCode = '';
      for (;;) {
        const suffix = `_V${versionNumber}`;
        versionCode = baseCode.slice(0, 32 - suffix.length) + suffix;
        if (!db.prepare('SELECT id FROM tax_components WHERE code = ?').get(versionCode)) break;
        versionNumber += 1;
      }
      const newId = crypto.randomUUID();
      const newEffectiveTo = input.effective_to && input.effective_to >= versionFrom
        ? input.effective_to
        : null;
      const versionTx = db.transaction(() => {
        db.prepare('UPDATE tax_components SET effective_to = ?, updated_at = ? WHERE id = ?')
          .run(oldTo, now, existing.id);
        db.prepare(`
          INSERT INTO tax_components (
            id, code, label, kind, calc_type, rate, fixed_amount, base,
            price_includes, in_vat_base, recoverable, applies_to,
            legal_reference, verification_status, verified_by, verified_at,
            effective_from, effective_to, active, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          newId, versionCode, input.label, input.kind, input.calc_type, input.rate,
          input.fixed_amount, input.base, input.price_includes, input.in_vat_base,
          input.recoverable, input.applies_to, input.legal_reference,
          input.verification_status, input.verified_by, input.verified_at,
          versionFrom, newEffectiveTo, input.active, input.notes, now, now
        );
        for (const membership of memberships) {
          db.prepare(`
            UPDATE tax_profile_components SET effective_to = ?
            WHERE profile_id = ? AND component_id = ?
          `).run(oldTo, membership.profile_id, existing.id);
          db.prepare(`
            INSERT INTO tax_profile_components (profile_id, component_id, sort_order, effective_from, effective_to)
            VALUES (?, ?, ?, ?, NULL)
          `).run(membership.profile_id, newId, membership.sort_order, versionFrom);
        }
      });
      versionTx();

      const created = getTaxComponent(db, newId);
      auditTax(req, 'TAX_COMPONENT_VERSIONED', 'TAX_COMPONENT', newId, existing, {
        ...created,
        previous_component_id: existing.id,
        profile_ids: memberships.map(membership => membership.profile_id)
      });
      res.json(created);
      return;
    }

    db.prepare(`
      UPDATE tax_components SET
        code = ?, label = ?, kind = ?, calc_type = ?, rate = ?, fixed_amount = ?,
        base = ?, price_includes = ?, in_vat_base = ?, recoverable = ?,
        applies_to = ?, legal_reference = ?, verification_status = ?,
        verified_by = ?, verified_at = ?, effective_from = ?, effective_to = ?,
        active = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(
      input.code,
      input.label,
      input.kind,
      input.calc_type,
      input.rate,
      input.fixed_amount,
      input.base,
      input.price_includes,
      input.in_vat_base,
      input.recoverable,
      input.applies_to,
      input.legal_reference,
      input.verification_status,
      input.verified_by,
      input.verified_at,
      input.effective_from,
      input.effective_to,
      input.active,
      input.notes,
      now,
      existing.id
    );

    const updated = getTaxComponent(db, existing.id);
    auditTax(
      req,
      'TAX_COMPONENT_UPDATED',
      'TAX_COMPONENT',
      existing.id,
      existing,
      updated
    );
    res.json(updated);
  } catch (err: any) {
    const status = err?.code === 'SQLITE_CONSTRAINT_UNIQUE' ? 409 : 400;
    fail(res, status, err.message || 'Erreur lors de la mise à jour de la taxe.');
  }
});

// DELETE /api/tax/components/:id - only when no profile references it
taxRouter.delete('/components/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing = getTaxComponent(db, req.params.id);
    if (!existing) {
      fail(res, 404, 'Taxe introuvable.');
      return;
    }

    const used = db
      .prepare('SELECT COUNT(*) as count FROM tax_profile_components WHERE component_id = ?')
      .get(existing.id) as { count: number };
    if (Number(used.count) > 0) {
      fail(
        res,
        409,
        'Cette taxe est utilisée par un profil. Retirez-la du profil ou désactivez-la.'
      );
      return;
    }

    db.prepare('DELETE FROM tax_components WHERE id = ?').run(existing.id);
    auditTax(req, 'TAX_COMPONENT_DELETED', 'TAX_COMPONENT', existing.id, existing, null);
    res.json({ ok: true, id: existing.id });
  } catch (err: any) {
    fail(res, 400, err.message || 'Erreur lors de la suppression de la taxe.');
  }
});

function parseComponentIds(input: unknown): string[] | undefined {
  if (input === undefined) return undefined;
  if (!Array.isArray(input)) {
    throw new Error('component_ids doit être un tableau.');
  }
  const ids = input.map(value => String(value).trim()).filter(Boolean);
  if (new Set(ids).size !== ids.length) {
    throw new Error('Un composant est présent plusieurs fois.');
  }
  return ids;
}

function validateProfileComponents(
  db = getDb(),
  appliesTo: 'SALE' | 'PURCHASE',
  ids: string[]
): void {
  for (const id of ids) {
    const component = getTaxComponent(db, id);
    if (!component) throw new Error(`Composant introuvable: ${id}.`);
    if (component.applies_to !== 'BOTH' && component.applies_to !== appliesTo) {
      throw new Error(
        `La taxe ${component.code} ne s'applique pas aux profils ${appliesTo}.`
      );
    }
  }
}

function profileUsage(db = getDb(), id: string) {
  const products = db
    .prepare('SELECT COUNT(*) as count FROM skus WHERE tax_profile_id = ?')
    .get(id) as { count: number };
  const purchaseProducts = db
    .prepare('SELECT COUNT(*) as count FROM skus WHERE purchase_tax_profile_id = ?')
    .get(id) as { count: number };
  const purchaseSuppliers = db
    .prepare('SELECT COUNT(*) as count FROM suppliers WHERE default_purchase_tax_profile_id = ?')
    .get(id) as { count: number };
  const purchaseHistory = db
    .prepare(`
      SELECT
        (SELECT COUNT(*) FROM purchases WHERE tax_profile_id = ?) +
        (SELECT COUNT(*) FROM purchase_items WHERE tax_profile_id = ?) +
        (SELECT COUNT(*) FROM purchase_returns WHERE tax_profile_id = ?) as count
    `)
    .get(id, id, id) as { count: number };
  const isDefaultSale =
    (db.prepare("SELECT value FROM settings WHERE key = 'default_sale_tax_profile_id'").get() as any)
      ?.value === id;
  const isDefaultPurchase =
    (db.prepare("SELECT value FROM settings WHERE key = 'default_purchase_tax_profile_id'").get() as any)
      ?.value === id;
  return {
    product_count: Number(products.count) || 0,
    purchase_assignment_count:
      (Number(purchaseProducts.count) || 0) +
      (Number(purchaseSuppliers.count) || 0) +
      (Number(purchaseHistory.count) || 0),
    is_default_sale: isDefaultSale,
    is_default_purchase: isDefaultPurchase
  };
}

// GET /api/tax/profiles
taxRouter.get('/profiles', (req: Request, res: Response) => {
  try {
    const appliesTo =
      req.query.applies_to === 'SALE' || req.query.applies_to === 'PURCHASE'
        ? req.query.applies_to
        : undefined;
    const db = getDb();
    const profiles = listTaxProfiles(db, {
      appliesTo,
      activeOnly: req.query.active === '1'
    });
    res.json(profiles.map(profile => ({ ...profile, ...profileUsage(db, profile.id) })));
  } catch (err: any) {
    fail(res, 500, err.message || 'Erreur lors de la lecture des profils fiscaux.');
  }
});

// POST /api/tax/profiles
taxRouter.post('/profiles', (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const code = String(body.code || '').trim().toUpperCase();
    if (!CODE_PATTERN.test(code)) {
      throw new Error('Le code doit comporter 2 à 32 caractères A-Z, 0-9 ou _.');
    }
    const label = text(body.label, 'Le libellé', 80, true) as string;
    const appliesTo = String(body.applies_to || '').trim().toUpperCase();
    if (appliesTo !== 'SALE' && appliesTo !== 'PURCHASE') {
      throw new Error('applies_to doit être SALE ou PURCHASE.');
    }
    const componentIds = parseComponentIds(body.component_ids) ?? [];
    const db = getDb();
    validateProfileComponents(db, appliesTo, componentIds);

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const active = flag(body.active, 'active', 1);
    const notes = text(body.notes, 'Les notes', 500);

    const createTx = db.transaction(() => {
      db.prepare(`
        INSERT INTO tax_profiles (id, code, label, applies_to, active, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, code, label, appliesTo, active, notes, now, now);

      const insertComponent = db.prepare(`
        INSERT INTO tax_profile_components (profile_id, component_id, sort_order)
        VALUES (?, ?, ?)
      `);
      componentIds.forEach((componentId, index) => {
        insertComponent.run(id, componentId, (index + 1) * 10);
      });
    });
    createTx();

    const created = getTaxProfile(db, id);
    auditTax(req, 'TAX_PROFILE_CREATED', 'TAX_PROFILE', id, null, created);
    res.status(201).json(created);
  } catch (err: any) {
    const status = err?.code === 'SQLITE_CONSTRAINT_UNIQUE' ? 409 : 400;
    fail(res, status, err.message || 'Erreur lors de la création du profil fiscal.');
  }
});

// PUT /api/tax/profiles/:id
taxRouter.put('/profiles/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing = getTaxProfile(db, req.params.id);
    if (!existing) {
      fail(res, 404, 'Profil fiscal introuvable.');
      return;
    }

    const body = req.body || {};
    const code = String(body.code ?? existing.code).trim().toUpperCase();
    if (!CODE_PATTERN.test(code)) {
      throw new Error('Le code doit comporter 2 à 32 caractères A-Z, 0-9 ou _.');
    }
    const label = text(body.label ?? existing.label, 'Le libellé', 80, true) as string;
    const appliesTo = String(body.applies_to ?? existing.applies_to).trim().toUpperCase();
    if (appliesTo !== 'SALE' && appliesTo !== 'PURCHASE') {
      throw new Error('applies_to doit être SALE ou PURCHASE.');
    }

    const componentIds =
      parseComponentIds(body.component_ids) ??
      existing.components.map(component => component.id);
    validateProfileComponents(db, appliesTo, componentIds);

    const usage = profileUsage(db, existing.id);
    if (appliesTo !== existing.applies_to) {
      if (usage.is_default_sale || usage.is_default_purchase) {
        fail(res, 409, 'Changez le profil par défaut avant de modifier sa portée.');
        return;
      }
      if (appliesTo === 'PURCHASE' && usage.product_count > 0) {
        fail(res, 409, 'Ce profil est assigné à des articles de vente.');
        return;
      }
      if (appliesTo === 'SALE' && usage.purchase_assignment_count > 0) {
        fail(res, 409, 'Ce profil est assigné à des achats (articles, matières ou fournisseurs).');
        return;
      }
    }

    const now = new Date().toISOString();
    const active = flag(body.active, 'active', existing.active);
    const notes = text(body.notes ?? existing.notes, 'Les notes', 500);

    const updateTx = db.transaction(() => {
      db.prepare(`
        UPDATE tax_profiles
        SET code = ?, label = ?, applies_to = ?, active = ?, notes = ?, updated_at = ?
        WHERE id = ?
      `).run(code, label, appliesTo, active, notes, now, existing.id);

      // T3: memberships are dated, never deleted. Removed components close
      // yesterday; added components open today; kept rows only change order.
      // Re-adding a previously closed component reopens its single membership
      // row (the PK allows one row per pair, so a past gap is not modelled).
      const today = businessDateISO();
      const yesterday = dayBefore(today);
      const insertComponent = db.prepare(`
        INSERT INTO tax_profile_components (profile_id, component_id, sort_order, effective_from, effective_to)
        VALUES (?, ?, ?, ?, NULL)
      `);
      const closeMembership = db.prepare(`
        UPDATE tax_profile_components SET effective_to = ?
        WHERE profile_id = ? AND component_id = ?
      `);
      const reopenMembership = db.prepare(`
        UPDATE tax_profile_components SET effective_to = NULL, sort_order = ?
        WHERE profile_id = ? AND component_id = ?
      `);
      const updateSortOrder = db.prepare(`
        UPDATE tax_profile_components SET sort_order = ?
        WHERE profile_id = ? AND component_id = ?
      `);
      const openRows: any[] = db.prepare(`
        SELECT component_id FROM tax_profile_components
        WHERE profile_id = ? AND effective_to IS NULL
      `).all(existing.id);
      const openIds = new Set(openRows.map(row => row.component_id as string));
      for (const row of openRows) {
        if (!componentIds.includes(row.component_id)) {
          closeMembership.run(yesterday, existing.id, row.component_id);
        }
      }
      componentIds.forEach((componentId, index) => {
        const sortOrder = (index + 1) * 10;
        if (openIds.has(componentId)) {
          updateSortOrder.run(sortOrder, existing.id, componentId);
          return;
        }
        const closed: any = db.prepare(`
          SELECT effective_to FROM tax_profile_components
          WHERE profile_id = ? AND component_id = ?
        `).get(existing.id, componentId);
        if (closed) {
          reopenMembership.run(sortOrder, existing.id, componentId);
        } else {
          insertComponent.run(existing.id, componentId, sortOrder, today);
        }
      });
    });
    updateTx();

    const updated = getTaxProfile(db, existing.id);
    auditTax(
      req,
      'TAX_PROFILE_UPDATED',
      'TAX_PROFILE',
      existing.id,
      existing,
      updated
    );
    res.json(updated);
  } catch (err: any) {
    const status = err?.code === 'SQLITE_CONSTRAINT_UNIQUE' ? 409 : 400;
    fail(res, status, err.message || 'Erreur lors de la mise à jour du profil fiscal.');
  }
});

// DELETE /api/tax/profiles/:id - only when unused and not a default
taxRouter.delete('/profiles/:id', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const existing = getTaxProfile(db, req.params.id);
    if (!existing) {
      fail(res, 404, 'Profil fiscal introuvable.');
      return;
    }

    const usage = profileUsage(db, existing.id);
    if (usage.is_default_sale || usage.is_default_purchase) {
      fail(res, 409, 'Ce profil est le profil par défaut. Choisissez-en un autre d’abord.');
      return;
    }
    if (usage.product_count > 0) {
      fail(res, 409, 'Ce profil est assigné à des articles. Réassignez-les d’abord.');
      return;
    }
    if (usage.purchase_assignment_count > 0) {
      fail(res, 409, 'Ce profil est assigné à des achats (articles, matières ou fournisseurs). Réassignez-les d’abord.');
      return;
    }

    db.prepare('DELETE FROM tax_profiles WHERE id = ?').run(existing.id);
    auditTax(req, 'TAX_PROFILE_DELETED', 'TAX_PROFILE', existing.id, existing, null);
    res.json({ ok: true, id: existing.id });
  } catch (err: any) {
    fail(res, 400, err.message || 'Erreur lors de la suppression du profil fiscal.');
  }
});

// GET /api/tax/skus - compact SKU catalogue for profile assignment
taxRouter.get('/skus', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const rows = db.prepare(`
      SELECT
        s.id, s.code, s.name, s.variant_label, s.active, s.tax_profile_id,
        tp.code as tax_profile_code,
        tp.label as tax_profile_label,
        s.purchase_tax_profile_id,
        ptp.code as purchase_tax_profile_code,
        ptp.label as purchase_tax_profile_label,
        p.name as product_name
      FROM skus s
      JOIN products p ON p.id = s.product_id
      LEFT JOIN tax_profiles tp ON tp.id = s.tax_profile_id
      LEFT JOIN tax_profiles ptp ON ptp.id = s.purchase_tax_profile_id
      WHERE s.active = 1
      ORDER BY p.name ASC, s.variant_label ASC
    `).all();
    res.json(rows);
  } catch (err: any) {
    fail(res, 500, err.message || 'Erreur lors de la lecture des articles.');
  }
});

// PUT /api/tax/skus/:skuId - assign or clear sale and/or purchase profiles
taxRouter.put('/skus/:skuId', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const sku: any = db
      .prepare('SELECT id, code, name, tax_profile_id, purchase_tax_profile_id FROM skus WHERE id = ?')
      .get(req.params.skuId);
    if (!sku) {
      fail(res, 404, 'SKU introuvable.');
      return;
    }

    const body = req.body || {};
    const hasSale = Object.prototype.hasOwnProperty.call(body, 'tax_profile_id');
    const hasPurchase = Object.prototype.hasOwnProperty.call(body, 'purchase_tax_profile_id');
    if (!hasSale && !hasPurchase) {
      fail(res, 400, 'Indiquez tax_profile_id ou purchase_tax_profile_id.');
      return;
    }

    const resolveProfile = (
      raw: unknown,
      expected: 'SALE' | 'PURCHASE',
      label: string
    ): string | null => {
      const profileId =
        raw === null || raw === undefined || raw === '' ? null : String(raw).trim() || null;
      if (!profileId) return null;
      const profile: any = db
        .prepare('SELECT id, applies_to, active FROM tax_profiles WHERE id = ?')
        .get(profileId);
      if (!profile) {
        throw new TaxCalculationError(404, 'Profil fiscal introuvable.');
      }
      if (profile.active !== 1) {
        throw new TaxCalculationError(409, 'Ce profil fiscal est inactif.');
      }
      if (profile.applies_to !== expected) {
        throw new TaxCalculationError(
          409,
          `Un ${label} doit utiliser un profil ${expected}.`
        );
      }
      return profileId;
    };

    const saleProfileId = hasSale
      ? resolveProfile(body.tax_profile_id, 'SALE', 'article de vente')
      : sku.tax_profile_id;
    const purchaseProfileId = hasPurchase
      ? resolveProfile(body.purchase_tax_profile_id, 'PURCHASE', 'article d’achat')
      : sku.purchase_tax_profile_id;

    db.prepare(`
      UPDATE skus
      SET tax_profile_id = ?, purchase_tax_profile_id = ?, updated_at = ?
      WHERE id = ?
    `).run(saleProfileId, purchaseProfileId, new Date().toISOString(), sku.id);

    const updated = db
      .prepare('SELECT id, code, name, tax_profile_id, purchase_tax_profile_id FROM skus WHERE id = ?')
      .get(sku.id);
    auditTax(
      req,
      'SKU_TAX_PROFILE_ASSIGNED',
      'SKU',
      sku.id,
      { tax_profile_id: sku.tax_profile_id, purchase_tax_profile_id: sku.purchase_tax_profile_id },
      { tax_profile_id: saleProfileId, purchase_tax_profile_id: purchaseProfileId }
    );
    res.json(updated);
  } catch (err: any) {
    fail(res, err.status || 400, err.message || 'Erreur lors de l’assignation du profil fiscal.');
  }
});

// GET /api/tax/effective/:skuId - what checkout will use today
taxRouter.get('/effective/:skuId', (req: Request, res: Response) => {
  try {
    const db = getDb();
    const sku: any = db
      .prepare('SELECT id FROM skus WHERE id = ?')
      .get(req.params.skuId);
    if (!sku) {
      fail(res, 404, 'SKU introuvable.');
      return;
    }

    const result = resolveSaleTaxProfile(db, sku.id);
    res.json(result);
  } catch (err: any) {
    fail(res, 500, err.message || 'Erreur lors de la résolution du profil fiscal.');
  }
});
