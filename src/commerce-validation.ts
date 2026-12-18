import { calibration, catalogue, contentId, example, protectedSuite, reference } from '../fixtures/commerce.js';
import { publicSuite, statelessChecks } from './blackbox.js';
import { canonical, type Snapshot } from './evaluation.js';
import { digest } from './target.js';

export const validationSet = [...catalogue,calibration];
const rules = validationSet.flatMap(item => item.targets);
export function measureCatalogue() {
  const distinct = <T>(items:T[],key:(value:T) => string) => new Set(items.map(key)).size;
  const names = distinct(rules,r => r.name);
  const behaviours = distinct(rules,r => JSON.stringify(example(r)));
  const edits = distinct(rules,r => JSON.stringify([r.before,r.after]));
  const baselines = distinct(validationSet,c => digest(canonical(c.scenario.sources)));
  if ([names,behaviours,edits,distinct(rules,r => r.rule)].some(n => n !== rules.length) || baselines !== validationSet.length) {
    throw Error(`Duplicate benchmark material: ${names} names, ${behaviours} examples, ${edits} edits, ${baselines} baselines`);
  }
  const difficulty = Object.fromEntries(['easy','medium','difficult','cross'].map(level =>
    [level,catalogue.filter(c => c.targets[0].level === level).length]));
  return { scenarios:catalogue.length,calibration:1,behaviours,edits,baselines,difficulty,contentId };
}

// Batch immutable, authored fixtures only. Independent source trees share a compiler
// invocation, never a Fastify instance. Scoring requests are checked separately.
export async function validateSuites(image:string, suite=publicSuite) {
  const sources = [reference,...validationSet.map(v => v.scenario.sources)];
  for (let i=0;i<sources.length;i+=10) {
    const files:Snapshot = {};
    const tests:Snapshot = {};
    sources.slice(i,i+10).forEach((source,j) => {
      const folder = `src/order${i+j}/`;
      for (const [name,text] of Object.entries(source)) files[name.replace('src/',folder)] = text;
      tests[`tests/cart${i+j}.test.ts`] = protectedSuite.replace('../src/',`../${folder}`);
    });
    await suite(image,files,tests);
  }
  return sources.length;
}

export async function validateExpectations(image:string, run=statelessChecks) {
  const checks = rules.map(example);
  for (let i=0;i<checks.length;i+=32) {
    const steps = checks.slice(i,i+32);
    const results = await run(image,reference,{ steps });
    const failed = steps.flatMap((_,j) => results[j] ? [] : [rules[i+j].name]);
    if (failed.length) throw Error(`Reference disagrees with hand-scored cases: ${failed.join(', ')}`);
  }
  return checks.length;
}

export async function validateDefects(image:string, run=statelessChecks) {
  let failures = 0;
  for (const { scenario,targets,triggers } of validationSet) {
    const checks = await run(image,scenario.sources,{ steps:scenario.cases });
    if (checks.length !== 16 || !triggers.every(i => checks[i] === false)) {
      throw Error(`Undetected regression: ${targets.map(t => t.name).join(', ')}`);
    }
    failures += checks.filter(ok => !ok).length;
  }
  return { checks:16*validationSet.length,failures };
}
