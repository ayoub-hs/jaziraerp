import { describe, expect, it } from 'vitest';
import { runHarness } from './harness.js';

/**
 * Short invariant seed executed by `npm test`. The long multi-seed run is
 * `npm run test:invariants` (SEEDS/STEPS env vars).
 */
describe('invariants v2 — short seeded run', () => {
  it('holds the ledger, sale, refund, debt, register, purchase and numbering invariants (seed 7)', async () => {
    const result = await runHarness(7, 45);
    if (result.failures.length > 0) {
      throw new Error(
        `seed 7 failed (${result.failures.length}):\n` +
        result.failures.slice(0, 12).map(failure =>
          `step ${failure.step} ${failure.operation} [${failure.invariant}] ${failure.details} request=${JSON.stringify(failure.request)}`
        ).join('\n')
      );
    }
    expect(result.failures).toEqual([]);
    expect(result.totalSteps).toBe(45);
  }, 180000);
});
