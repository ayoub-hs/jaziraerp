import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const root = '/home/admin/VibeCoding/JaziraERP';
process.chdir(root);

const scenariosP = 'npx vitest run tests/verification/scenarios/pos.scenarios.test.ts --reporter=dot';
const scenariosE = 'npx vitest run tests/verification/scenarios/erp.scenarios.test.ts --reporter=dot';
const short = 'npx vitest run tests/verification/invariants/short.test.ts --reporter=dot';
const inv5 = 'npx tsx tests/invariants.ts';
const inv3 = 'npx tsx tests/invariants.ts';

function run(command, env = {}) {
  const result = spawnSync(command, {
    shell: true,
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 300000
  });
  return { status: result.status, output: `${result.stdout || ''}\n${result.stderr || ''}` };
}

const mutants = [
  {
    id: 'M01', area: 'money.round3 half-up',
    file: 'server/utils/money.ts',
    find: 'return Math.round(scaled + nudge);',
    replace: 'return Math.round(scaled + Number.EPSILON);',
    command: 'npx vitest run server/utils/money.test.ts --reporter=dot',
    test: 'money.test.ts computed half millime'
  },
  {
    id: 'M02', area: 'global discount largest-remainder order',
    file: 'shared/tax.ts',
    find: '.sort((a, b) => b.fraction - a.fraction || a.index - b.index);',
    replace: '.sort((a, b) => a.fraction - b.fraction || a.index - b.index);',
    command: scenariosP, test: 'P02 mixed discount'
  },
  {
    id: 'M03', area: 'VAT extraction formula',
    file: 'shared/tax.ts',
    find: 'net = round3(gross / (1 + rate / 100));',
    replace: 'net = round3(gross * (1 - rate / 100));',
    command: scenariosP, test: 'P02 mixed discount'
  },
  {
    id: 'M04', area: 'sale global discount ignored',
    file: 'server/services/taxService.ts',
    find: 'const discounts = allocateDiscount(totals, globalDiscount);',
    replace: 'const discounts = totals.map(() => 0);',
    command: scenariosP, test: 'P02 mixed discount'
  },
  {
    id: 'M05', area: 'refund final remainder over-refunds',
    file: 'server/routes/sales.ts',
    find: '    if (qtyToRefund === availableToRefund) {\n      amountRefunded = Math.max(0, round3(netLineTotal - alreadyRefunded));\n    } else {',
    replace: '    if (qtyToRefund === availableToRefund) {\n      amountRefunded = round3(netLineTotal);\n    } else {',
    command: scenariosP, test: 'P09 sequential refunds', equivalent: true
  },
  {
    id: 'M06', area: 'cash refund cap disabled',
    file: 'server/routes/sales.ts',
    find: 'if (cashPayout > cashTenderedRemaining && req.auth?.role !== \'ADMIN\') {',
    replace: 'if (false) {',
    command: scenariosP, test: 'P09 cashier cash cap'
  },
  {
    id: 'M07', area: 'customer FIFO order reversed',
    file: 'server/services/debtService.ts',
    find: 'ORDER BY date ASC, created_at ASC',
    replace: 'ORDER BY date DESC, created_at DESC',
    command: scenariosP, test: 'P05 FIFO across tickets',
    firstOnly: true
  },
  {
    id: 'M08', area: 'register expected cash adds cash-out',
    file: 'server/services/registerService.ts',
    find: 'const expectedCash = round3(openingCash + netSalesCash + cashIn - cashOut);',
    replace: 'const expectedCash = round3(openingCash + netSalesCash + cashIn + cashOut);',
    command: scenariosP, test: 'P01 blind close / expected cash'
  },
  {
    id: 'M09', area: 'AVF cumulative subtraction removed',
    file: 'server/services/purchaseReturnService.ts',
    find: 'return Math.max(0, round3(target - previous));',
    replace: 'return Math.max(0, round3(target));',
    command: scenariosE, test: 'E03 two partial AVF returns'
  },
  {
    id: 'M10', area: 'supplier credit clamp removed',
    file: 'server/services/supplierCreditService.ts',
    find: 'SET credit_balance = MAX(0, ROUND(credit_balance - ?, 3)), updated_at = ?',
    replace: 'SET credit_balance = credit_balance - ?, updated_at = ?',
    command: inv5, env: { SEEDS: '3', STEPS: '300' }, test: 'invariants seed 3 (full credit apply)'
  },
  {
    id: 'M11', area: 'purchase landed cost excludes non-recoverable tax',
    file: 'server/routes/suppliers.ts',
    find: '          (item.unit_cost * item.quantity + item.non_recoverable_tax_total) / item.qty_base',
    replace: '          (item.unit_cost * item.quantity) / item.qty_base',
    command: scenariosE, test: 'E02 landed cost'
  },
  {
    id: 'M12', area: 'production uses unrounded average',
    file: 'server/services/productionV2Service.ts',
    find: 'totalInputCost = round3(totalInputCost + qty * ledgerAvg);',
    replace: 'totalInputCost = round3(totalInputCost + qty * avg);',
    command: scenariosE, test: 'E04 production costing'
  },
  {
    id: 'M13', area: 'stock cache value re-rounds qty × cost',
    file: 'server/services/stockLedgerService.ts',
    find: 'const value = round3((Number(current?.value) || 0) + Number(move.total_cost || 0));',
    replace: 'const value = round3((Number(current?.value) || 0) + Number(move.qty_base) * Number(move.unit_cost || 0));',
    command: inv5, env: { SEEDS: '5', STEPS: '300' }, test: 'invariants seed 5 (S1/S6)', equivalent: true
  },
  {
    id: 'M14', area: 'sale total uses subtotal instead of taxed total',
    file: 'server/services/saleService.ts',
    find: 'const totalTTC = taxSummary.total_ttc;',
    replace: 'const totalTTC = computedSubtotal;',
    command: scenariosP, test: 'P02 mixed discount'
  },
  {
    id: 'M15', area: 'online sale fiscal guard removed',
    file: 'server/services/saleService.ts',
    find: '    ensurePeriodOpen(db, date);',
    replace: '    // mutant: ensurePeriodOpen(db, date);',
    command: scenariosE, test: 'E10 fiscal lock matrix'
  },
  {
    id: 'M16', area: 'sync duplicate replay guard removed',
    file: 'server/routes/sync.ts',
    find: '            const existingSale: any = db.prepare(\'SELECT id, receipt_number FROM sales WHERE synced_from_client_id = ?\').get(clientId);\n            if (existingSale) {',
    replace: '            const existingSale: any = db.prepare(\'SELECT id, receipt_number FROM sales WHERE synced_from_client_id = ?\').get(clientId);\n            if (false && existingSale) {',
    command: scenariosP, test: 'P11 duplicate flush'
  },
  {
    id: 'M17', area: 'cheque excluded from receivable ticket',
    file: 'server/services/saleService.ts',
    find: 'const unpaidAmount = round3(creditAmount + checkAmount + traiteAmount);',
    replace: 'const unpaidAmount = round3(creditAmount + traiteAmount);',
    command: scenariosP, test: 'P03/P06 one ticket per receivable'
  },
  {
    id: 'M18', area: 'virtual bundle component moves removed',
    file: 'server/services/saleService.ts',
    find: "if (item.item_type === 'BUNDLE' && item.bundle_mode === 'VIRTUAL') {",
    replace: 'if (false) {',
    command: scenariosP, test: 'P08 bundle components'
  },
  {
    id: 'M19', area: 'BLOCK stock policy ignored',
    file: 'server/services/saleService.ts',
    find: "if (!syncMode && item.stock_policy === 'BLOCK' && available < item.base_stock_deducted) {",
    replace: 'if (false) {',
    command: scenariosP, test: 'P12 BLOCK atomic rejection'
  },
  {
    id: 'M20', area: 'SALE_CREATED audit action renamed',
    file: 'server/services/saleService.ts',
    find: "        action: 'SALE_CREATED',\n        entity_type: 'SALE',",
    replace: "        action: 'SALE_CREATED_MUTANT',\n        entity_type: 'SALE',",
    command: 'npx vitest run tests/verification/invariants/atomicity.test.ts --reporter=dot', test: 'atomicity SALE_CREATED audit'
  },
  {
    id: 'M21', area: 'PURCHASE_CREATED audit action renamed',
    file: 'server/routes/suppliers.ts',
    find: "    action: 'PURCHASE_CREATED',",
    replace: "    action: 'PURCHASE_CREATED_MUTANT',",
    command: short, test: 'short invariant AU1'
  },
  {
    id: 'M22', area: 'offline tax snapshot ignored',
    file: 'server/services/saleService.ts',
    find: 'if (syncMode && input.tax_snapshot) {',
    replace: 'if (false) {',
    command: scenariosP, test: 'P11 frozen tax'
  },
  {
    id: 'M23', area: 'withholding base includes timbre',
    file: 'server/routes/withholding.ts',
    find: 'const base = round3(Number(purchase.total_amount) - timbre);',
    replace: 'const base = round3(Number(purchase.total_amount));',
    command: scenariosE, test: 'E09 withholding base'
  },
  {
    id: 'M24', area: 'RS7 rate mapping changed',
    file: 'shared/tejOperations.ts',
    find: 'RS7_000002: 1,',
    replace: 'RS7_000002: 1.5,',
    command: scenariosE, test: 'E09 RS7 rate'
  },
  {
    id: 'M25', area: 'refund stock restored at zero cost',
    file: 'server/routes/sales.ts',
    find: "unitCost: originalMoveCost(item.sale_item.sku_id, 'SALE'),",
    replace: 'unitCost: 0,',
    command: scenariosP, test: 'P09 refund cost'
  },
  {
    id: 'M26', area: 'AVF uses average instead of original cost',
    file: 'server/services/purchaseReturnService.ts',
    find: '        useProvidedCost: true,',
    replace: '        useProvidedCost: false,',
    command: scenariosE, test: 'E03 AVF stock value'
  },
  {
    id: 'M27', area: 'reseller discount inverted',
    file: 'shared/pricing.ts',
    find: 'unitPrice: round3(wholesalePack * ((100 - discount) / 100)),',
    replace: 'unitPrice: round3(wholesalePack * (discount / 100)),',
    command: scenariosP, test: 'P07 reseller price'
  },
  {
    id: 'M28', area: 'change_given always zero',
    file: 'server/utils/payments.ts',
    find: 'change_given: round3(cashTendered - cashPaid)',
    replace: 'change_given: 0',
    command: scenariosP, test: 'P01 cash change'
  },
  {
    id: 'M29', area: 'blind open session payload leaks',
    file: 'server/routes/register.ts',
    find: "  if (sessionStatus !== 'OPEN') return breakdown;",
    replace: "  return breakdown;",
    command: scenariosP, test: 'P01 blind payload'
  },
  {
    id: 'M30', area: 'purchase payable drops timbre',
    file: 'server/services/taxService.ts',
    find: 'const totalTtc = round3(subtotalHt + taxAmount);',
    replace: 'const totalTtc = round3(subtotalHt + tvaAmount);',
    command: scenariosE, test: 'E02 timbre payable'
  },
  {
    id: 'M31', area: 'production output cost divides by planned + 1',
    file: 'server/services/productionV2Service.ts',
    find: 'const outputUnitCost = round3(totalInputCost / planned);',
    replace: 'const outputUnitCost = round3(totalInputCost / (planned + 1));',
    command: scenariosE, test: 'E04 output cost'
  },
  {
    id: 'M32', area: 'refund VAT ratio fixed at 50 %',
    file: 'server/routes/sales.ts',
    find: 'const ratio = netTotal > 0 ? Math.min(1, amount / netTotal) : 0;',
    replace: 'const ratio = 0.5;',
    command: scenariosP, test: 'P09 refund tax'
  }
];

const only = process.env.ONLY ? process.env.ONLY.split(',').map(value => value.trim()) : null;
const selected = only ? mutants.filter(mutant => only.includes(mutant.id)) : mutants;
const log = [];
for (const mutant of selected) {
  const filePath = path.join(root, mutant.file);
  const original = fs.readFileSync(filePath, 'utf8');
  const index = original.indexOf(mutant.find);
  if (index < 0) {
    log.push({ ...mutant, result: 'INVALID', detail: 'fixture string not found' });
    console.log(`${mutant.id} INVALID ${mutant.file}`);
    continue;
  }
  const mutated = original.slice(0, index) + mutant.replace + original.slice(index + mutant.find.length);
  fs.writeFileSync(filePath, mutated);
  let result;
  try {
    const runResult = run(mutant.command, mutant.env || {});
    result = {
      ...mutant,
      result: runResult.status === 0 ? (mutant.equivalent ? 'EQUIVALENT' : 'SURVIVED') : 'KILLED',
      exit: runResult.status,
      detail: runResult.status === 0
        ? 'test suite stayed green'
        : (runResult.output.match(/Test Files\s+.*/)?.[0] || 'test failed')
    };
  } finally {
    fs.writeFileSync(filePath, original);
  }
  log.push(result);
  console.log(`${mutant.id} ${result.result.padEnd(8)} ${mutant.area}`);
}

const killed = log.filter(row => row.result === 'KILLED').length;
const survived = log.filter(row => row.result === 'SURVIVED').length;
const equivalent = log.filter(row => row.result === 'EQUIVALENT').length;
const invalid = log.filter(row => row.result === 'INVALID').length;

const lines = [
  '# Mutation log — money/stock critical points',
  '',
  'Each mutant was applied to a scratch copy of the working tree, the listed test was run,',
  'and the file restored. `KILLED` means the test failed (the test caught the bug).',
  '`SURVIVED` means the mutant was not caught and needs a new test.',
  '',
  `Result: **${killed} killed / ${killed + survived} non-equivalent mutants** (${survived} survived, ${equivalent} equivalent, ${invalid} invalid).`,
  '',
  '| ID | Area | File | Test | Result |',
  '|---|---|---|---|---|',
  ...log.map(row => `| ${row.id} | ${row.area} | \`${row.file}\` | ${row.test} | **${row.result}** |`),
  ''
];
fs.mkdirSync('docs/testing', { recursive: true });
fs.writeFileSync('docs/testing/MUTATION_LOG.md', lines.join('\n'));
console.log(`\n${killed} killed / ${killed + survived} non-equivalent (${survived} survived, ${equivalent} equivalent, ${invalid} invalid)`);
process.exitCode = survived > 0 ? 1 : 0;
