import { fileURLToPath } from 'node:url';
import { calibrationReport, pipelineReport } from '../src/telemetry.js';
import { runPortfolio } from '../src/portfolio.js';

const [id, image, mode, budget, ...rest] = process.argv.slice(2);
const calibration = budget === 'calibrate';
const timed = rest.at(-2) === 'hours' && /^[1-8]$/.test(rest.at(-1)!);
const hours = timed ? Number(rest.splice(-2)[1]) : undefined;
if (timed && budget !== 'shift' && budget !== 'legacy') throw Error('Hours require a portfolio shift');
const limited = rest.at(-2) === 'attempts' && /^[1-9]\d{0,4}$/.test(rest.at(-1)!);
const maxAttempts = limited ? Number(rest.splice(-2)[1]) : undefined;
const pipeline = rest.at(-2) === 'pipeline' && /^(?:[1-9]|1[0-6])$/.test(rest.at(-1)!);
const queueCapacity = pipeline ? Number(rest.splice(-2)[1]) : undefined;
const teams = rest.length === 3 && rest[0] === 'teams' && rest.slice(1).every(n => /^[1-4]$/.test(n));
if (process.env.NEMESIS_EVALUATOR || !['offline','tirion'].includes(mode) || !['once','shift','legacy','calibrate'].includes(budget) || (calibration && limited) || ((pipeline || rest.length) && !teams)) {
  throw Error('Expected public portfolio options');
}
const directory = fileURLToPath(new URL('../.nemesis/portfolio/', import.meta.url));
const team = teams ? { red:Number(rest[1]), blue:Number(rest[2]) } : undefined;
const result = await runPortfolio({ id, image, directory, live:mode === 'tirion', rehearsal:budget === 'once' || calibration,
  team,calibration,legacy:budget === 'legacy',maxAttempts,pipeline,queueCapacity,hours });
const measurement = pipeline ? pipelineReport(result.team!.workers,result.elapsedMs) : calibration ? calibrationReport(result.history,result.team!.workers,result.elapsedMs) : undefined;
console.log(JSON.stringify({ ...result,measurement },null,2));
const liveProof = result.history.some(t => t.improved && t.redUsage.reportedSteps && t.blueUsage.reportedSteps);
if ((measurement && 'full' in measurement && !measurement.full) || (pipeline && result.rehearsal &&
    measurement && 'overlapMs' in measurement && !measurement.overlapMs) || result.status === 'human-review' || !result.history.some(t => t.improved) ||
    (result.mode === 'tirion' && !liveProof) || (result.rehearsal && (pipeline ? result.status !== 'rehearsed' || result.results.some(a => !a.trials) : result.history.length !== 2))) process.exitCode = 2;
