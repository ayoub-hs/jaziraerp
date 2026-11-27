import { runHarness } from './verification/invariants/harness.js';

/**
 * Long randomized invariant run.
 *
 *   SEEDS=20 STEPS=300 npm run test:invariants
 *
 * The defaults satisfy the verification campaign gate (≥ 20 seeds × 300 steps).
 * A failure prints the seed, step, operation, invariant, expected/actual in
 * millimes and the request body so the run is reproducible with `SEEDS=n`.
 */
async function main() {
  const seeds = process.env.SEEDS
    ? process.env.SEEDS.split(',').map(value => Number(value.trim())).filter(Number.isFinite)
    : Array.from({ length: 20 }, (_, index) => index + 1);
  const steps = Math.max(1, Number(process.env.STEPS) || 300);

  const all: any[] = [];
  const startedAt = Date.now();
  for (const seed of seeds) {
    const seedStarted = Date.now();
    const result = await runHarness(seed, steps);
    all.push(...result.failures.map(failure => ({ ...failure, seed })));
    console.log(
      `seed ${seed}: ${result.totalSteps} steps, ${result.failures.length} failures ` +
      `(${((Date.now() - seedStarted) / 1000).toFixed(1)} s)`
    );
    if (result.failures.length > 0) {
      for (const failure of result.failures.slice(0, 10)) {
        console.error(
          `  FAIL seed=${failure.seed} step=${failure.step} op=${failure.operation} ` +
          `[${failure.invariant}] ${failure.details} ` +
          (failure.request ? `request=${JSON.stringify(failure.request)}` : '')
        );
      }
    }
  }

  console.log(`Total: ${seeds.length} seeds × ${steps} steps in ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
  if (all.length > 0) {
    console.error(`${all.length} invariant failures.`);
    process.exitCode = 1;
    return;
  }
  console.log('All v2 invariant checks passed.');
}

await main();
