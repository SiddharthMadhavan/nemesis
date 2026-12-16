import { fileURLToPath } from 'node:url';
import { runPortfolio } from '../src/portfolio.js';

const [id, image, mode, budget, ...rest] = process.argv.slice(2);
if (process.env.NEMESIS_EVALUATOR || !['offline','tirion'].includes(mode) || !['once','shift'].includes(budget) || rest.length) {
  throw Error('Expected public portfolio options');
}
const directory = fileURLToPath(new URL('../.nemesis/portfolio/', import.meta.url));
const result = await runPortfolio({ id, image, directory, live:mode === 'tirion', rehearsal:budget === 'once' });
console.log(JSON.stringify(result,null,2));
const liveProof = result.history.some(t => t.improved && t.redUsage.reportedSteps && t.blueUsage.reportedSteps);
if (result.status === 'human-review' || !result.history.some(t => t.improved) ||
    (result.mode === 'tirion' && !liveProof) || (result.rehearsal && result.history.length !== 2)) process.exitCode = 2;
