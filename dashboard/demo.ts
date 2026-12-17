import type { Row, Run } from './schema.js';

// A separate, synthetic training display. Never written to disk or mixed into the run directory.
const started = Date.UTC(2026, 0, 1);
const usage = { attempts:0, reportedSteps:0, durationMs:0, unreported:0, error:null };
const history:Row[] = [];
function trial(scenario:Row['scenario'], policy:Row['policy'], index:number, before:number, after:number, reproduced = true) {
  const n = history.length;
  const money = index >= 8 && index <= 11;
  const improved = after > before;
  history.push({ scenario, policy, index, before, after, reproduced, improved,
    trialId:`training-${scenario === 'checkout' ? 0 : 1}-${policy}-${history.filter(t => t.scenario === scenario && t.policy === policy).length}`,
    red:money ? 'money' : 'boundaries', blue:money ? 'rounding' : 'comparisons',
    finished:started + (n + 1) * 105000, elapsedMs:100000, falsePositive:!reproduced, regressions:0,
    suiteFailure:false, redUsage:usage, blueUsage:usage, review:false,
    candidate:reproduced ? `${n}`.repeat(64) : null, snapshot:improved ? `${n + 1}`.repeat(64) : null,
    omega:{ total:15, journaled:15, replayed:n === 2 ? 4 : 0 } });
}
trial('checkout','adaptive',0,10,12);
trial('checkout','fixed',0,10,12);
trial('checkout','adaptive',8,12,16);
trial('checkout','fixed',4,12,12,false);
trial('checkout','fixed',8,12,16);
trial('wholesale','fixed',0,10,16);
trial('wholesale','adaptive',8,10,16);
export const demo:Run = { version:1, id:'training', mode:'offline', rehearsal:false, status:'exhausted', cloud:'not-submitted',
  started, deadline:started + 21_600_000, elapsedMs:history.at(-1)!.finished - started, history,
  results:[...new Map(history.map(row => [`${row.scenario}:${row.policy}`, {
    scenario:row.scenario, policy:row.policy, initial:10, passed:row.after,
    trials:history.filter(t => t.scenario === row.scenario && t.policy === row.policy).length,
  }])).values()] };
