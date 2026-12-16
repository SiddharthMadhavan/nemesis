import { fileURLToPath } from 'node:url';
import { fixture } from '../fixtures/score.js';
import { qualityGate } from '../src/sonar.js';
import { Tirion } from '../src/tirion.js';
import { runShift } from '../src/workflow.js';

async function main() {
  const args = process.argv.slice(2);
  const smoke = args[0] === '--smoke' && args.length === 2;
  if (!smoke && !(args[0] === '--authorize-source' && args.length === 3 && args[1])) {
    throw new Error('Use npm run smoke -- SHIFT or npm run shift -- --authorize-source PATH SHIFT');
  }
  const env = process.env;
  const temporary = smoke ? fixture() : undefined;
  try {
    const result = await runShift({
      shiftId: args.at(-1)!, authorizedTarget: temporary?.root ?? args[1], disposable: smoke,
      directory: fileURLToPath(new URL('../.nemesis/', import.meta.url)),
      red: new Tirion({ profile: env.NEMESIS_RED_PROFILE, model: env.NEMESIS_RED_MODEL }),
      blue: new Tirion({ profile: env.NEMESIS_BLUE_PROFILE, model: env.NEMESIS_BLUE_MODEL }),
      gate: digest => qualityGate(digest, env.NEMESIS_SONAR_PROJECT, env.SONAR_TOKEN),
    });
    const { experiment, decision, completed } = result.checkpoint;
    if (!decision) throw new Error('Incomplete checkpoint');
    const { verification, disposition, sonar } = decision;
    // Keep source and diff in the local ledger, not in CI or console logs.
    console.log(JSON.stringify({ experiment, completed, disposition, sonar, issue: verification.issue,
      defect: verification.defect, actual: verification.actual, regressions: verification.regressions,
      protectedIntact: verification.protectedIntact, candidate: verification.patch?.digest,
      red: result.red, blue: result.blue, omega: result.omega, stats: result.stats }, null, 2));
    if (verification.issue || disposition === 'rejected') process.exitCode = 1;
    else if (disposition !== 'accepted') process.exitCode = 2;
  } finally { temporary?.dispose(); }
}

main().catch(error => {
  const reason = error instanceof Error && /^(Use npm|Omega activity incomplete|Shift already bound)/.test(error.message)
    ? error.message : 'Invalid target, shift ID, or unavailable controller state';
  console.error(reason);
  process.exitCode = 1;
});
