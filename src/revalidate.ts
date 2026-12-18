import type { Scenario } from '../fixtures/portfolio.js';
import { gain } from './demo.js';
import { checkProject } from './docker.js';
import { canonical, type Snapshot } from './evaluation.js';
import { patchedSources, propose } from './project.js';
import { digest } from './target.js';
import type { Arm, Allocation, Receipt, Services } from './teams.js';

export const revisionOf = (files:Snapshot) => digest(canonical(files));
export type Finding = NonNullable<Allocation['finding']>;
export type Candidate = { id:string; receipt:Receipt; base:Snapshot };
export type Current = Pick<Arm,'checks'|'files'>;
export type Verification = Services & { checkProject?:typeof checkProject };

// Every candidate is a complete alternative, never a set of changes to combine with a sibling.
// Reject competing writes to a changed file. For disjoint updates, the old proof is
// not transferable: re-establish the assertion twice and re-run all validation locally.
export async function revalidate(api:Verification, image:string, scenario:Scenario, current:Current,
  finding:Finding, index:number, candidate:Candidate):Promise<Receipt | null> {
  const { receipt,base } = candidate;
  const original = receipt.proof.patch;
  if (!original || current.checks[index]) return null;
  const edits = Object.entries(original.files).map(([path,source]) => ({path,source}));
  if (edits.some(({path}) => current.files[path] !== base[path])) return null;
  const workspace = api.createStore(current.files,scenario.suite);
  const project = api.inspectProject(workspace.root);
  if (project.revision !== workspace.revision || canonical(project.sources) !== canonical(current.files) ||
      project.tests['tests/cart.test.ts'] !== scenario.suite) throw Error('Revalidation workspace changed');
  const check = api.checkProject ?? checkProject;
  for (let i=0;i<2;i++) {
    const observed = await check(project,null,finding.probe,image);
    if (!observed.build || !observed.regressions || observed.probe !== 'assertion' ||
        observed.fingerprint !== finding.fingerprint) return null;
  }
  const patch = propose(project,edits);
  const verified = await check(project,patch,finding.probe,image);
  if (!verified.build || !verified.regressions || verified.probe !== 'passed' || verified.fingerprint !== null) return null;
  const files = patchedSources(project,patch);
  const score = await api.publicChecks(image,files,undefined,scenario.cases);
  if (score.digest !== revisionOf(files) || score.checks.length !== current.checks.length ||
      api.inspectProject(workspace.root).fingerprint !== project.fingerprint) throw Error('Stale verification evidence');
  if (!gain(current.checks,score.checks,index)) return null;
  return { ...receipt,files,candidate:patch.digest,proof:{ ...receipt.proof,patch,verified,score } };
}
