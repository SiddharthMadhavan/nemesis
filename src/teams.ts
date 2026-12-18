import type { Endurance } from './endurance.js';
import { type Scenario } from '../fixtures/portfolio.js';
import type { createStore, publicChecks } from '../fixtures/store.js';
import { gain, workers, type Trial } from './demo.js';
import { canonical, type Snapshot } from './evaluation.js';
import { patchedSources, type inspectProject } from './project.js';
import type { runProjectShift } from './project-shift.js';
import { planTrial, trialsPerPolicy, type Plan, type Policy } from './strategy.js';
import { digest } from './target.js';
import { metrics, type Observation, type Proof } from './telemetry.js';
import type { TeamRecord, WorkerRecord } from './team-telemetry.js';

export type Services = { now:() => number; createStore:typeof createStore; inspectProject:typeof inspectProject;
  runProjectShift:typeof runProjectShift; publicChecks:typeof publicChecks };
export type Arm = { files:Snapshot; checks:boolean[]; policy:Policy; local:Observation[] };
export type Allocation = { plan:Plan; reason:WorkerRecord['reason']; finding?:NonNullable<Proof['finding']> };
type Context = {
  api:Services; scenario:Scenario; arm:Arm; team:TeamRecord; trialId:string; directory:string; image:string;
  live:boolean; deadline:number; started:number; seen:Set<string>;
  checkpoint:<T>(key:string, work:() => T | Promise<T>) => Promise<T>;
  update:(records:WorkerRecord[]) => void;
  ledger?:Endurance;
};
export const moduleFor = (i:number) => i < 4 ? 'inventory' : i < 12 ? 'pricing' : 'orders';
// One public failure family per module and strategy; e.g. the two last-stock examples share credit.
export const family = (p:Plan) => `${moduleFor(p.index)}:${p.red}`;
const count = (checks:boolean[]) => checks.filter(Boolean).length;

export function allocate(team:TeamRecord, arm:Arm, history:Observation[], live:boolean, rehearsal:boolean) {
  const local = new Set(arm.local.map(t => t.trialId));
  const adaptive = new Set(history.filter(t => t.policy === 'adaptive').map(t => t.trialId));
  const prior = team.workers.filter(w => adaptive.has(w.trialId) && !local.has(w.trialId));
  const spent = team.workers.filter(w => local.has(w.trialId));
  const slots = (role:'red'|'blue') => Math.min(team.limits[role], (live && rehearsal ? 1 : trialsPerPolicy) - spent.filter(w => w.role === role).length);
  const blue = slots('blue');
  const red:Allocation[] = [];
  const remaining = [...arm.checks];
  // Red learns from unique findings. Blue learns only from dispatched competitors, not unused plans.
  const learning = (rows:WorkerRecord[]):Trial[] => rows.flatMap(w => w.role === 'red' ? [{
    index:w.index, red:w.strategy, reproduced:w.decision === 'credit', improved:false, blue:'comparisons' as const,
  }] : []);
  const repairs:Trial[] = [...prior,...spent].flatMap(w => w.role === 'blue' && w.dispatched !== undefined ? [{
    index:w.index, red:w.index >= 8 && w.index <= 11 ? 'money' : 'boundaries', blue:w.strategy,
    reproduced:true, improved:w.decision === 'retain',
  }] : []);
  const previous = learning(prior);
  const current = learning(spent);
  while (blue > 0 && red.length < slots('red')) {
    const diverse = remaining.map((passed,index) => passed || red.some(a => a.plan.red === (index >= 8 && index <= 11 ? 'money' : 'boundaries')));
    const checks = arm.policy === 'adaptive' && diverse.includes(false) ? diverse : remaining;
    const plan = planTrial(arm.policy,checks,current,previous,live ? undefined : arm.files,repairs);
    if (!plan) break;
    const tried = [...previous,...current].some(t => t.red === plan.red);
    red.push({ plan, reason:arm.policy === 'fixed' ? 'fixed' : tried ? 'exploit' : 'explore' });
    // Mask sibling examples so the next slot explores a different assignment.
    for (let i=0;i<remaining.length;i++) {
      const strategy = i >= 8 && i <= 11 ? 'money' : 'boundaries';
      if (moduleFor(i) === moduleFor(plan.index) && strategy === plan.red) remaining[i] = true;
    }
  }
  return { red, blue };
}

function bluePlans(red:Job[], slots:number) {
  const blue:Allocation[] = [];
  for (const job of red) {
    const finding = job.receipt?.proof.finding;
    if (!finding || !['reproduced','duplicate'].includes(job.record.outcome!) || blue.some(a => a.finding?.fingerprint === finding.fingerprint)) continue;
    const { plan } = job;
    blue.push({ plan, finding, reason:'confirmed' });
    blue.push({ plan:{ ...plan, blue:plan.blue === 'rounding' ? 'comparisons' : 'rounding' }, finding, reason:'compete' });
  }
  return blue.slice(0,slots);
}

function deduplicate(c:Context, red:Job[]) {
  const keys:string[] = [];
  for (const job of red) {
    if (job.record.outcome !== 'reproduced') continue;
    const fingerprint = job.receipt!.proof.finding!.fingerprint;
    const key = family(job.plan);
    if (keys.includes(fingerprint)) {
      job.record.outcome = 'duplicate';
      continue;
    }
    if (c.seen.has(key) || c.seen.has(fingerprint)) job.record.outcome = 'duplicate';
    keys.push(key,fingerprint);
  }
  return keys;
}

const uncertain = (job:Job) => job.record.outcome === 'review' || job.record.outcome === 'failed';
async function retire(c:Context, jobs:Job[], winner?:Job) {
  const decisions = await c.checkpoint(`retire-${jobs[0].record.role}-${c.trialId}`, () => jobs.map(({ record }) => ({
    id:record.id, retired:c.api.now(), decision:record.role === 'red'
      ? record.outcome === 'reproduced' ? 'credit' : 'no-credit'
      : record === winner?.record ? 'retain' : 'discard',
  })));
  jobs.forEach((job,i) => Object.assign(job.record,decisions[i]));
}

export async function teamWave(c:Context, allocation:ReturnType<typeof allocate>) {
  const records:WorkerRecord[] = [];
  const red = await batch(c,records,allocation.red);
  const keys = deduplicate(c,red);
  await retire(c,red);
  c.update(records);
  const ranked = [...red].sort((a,b) => Number(b.record.outcome === 'reproduced') - Number(a.record.outcome === 'reproduced'));
  const blueAllocation = await c.checkpoint(`blue-${c.trialId}`, () =>
    red.some(uncertain) || c.api.now() >= c.deadline ? [] : bluePlans(ranked,allocation.blue));
  const blue = await batch(c,records,blueAllocation);
  const jobs = [...red,...blue];
  const review = jobs.some(uncertain);
  // All candidates start at one immutable baseline. Never compose edits, even for disjoint files.
  const winner = review ? undefined : blue.filter(job => job.record.outcome === 'verified')
    .sort((a,b) => b.record.gain! - a.record.gain! || a.record.id.localeCompare(b.record.id))[0];
  if (blue.length) await retire(c,blue,winner);
  const selected = winner ?? blue[0] ?? red.find(job => job.record.outcome === 'reproduced') ?? red[0];
  const checks = winner?.receipt?.proof.score?.checks ?? c.arm.checks;
  const proofs = jobs.flatMap(job => job.receipt ? [job.receipt.proof] : []);
  const signals = metrics({ observed:null, verified:null, reproduced:false, uncertain:review, patch:null, score:null,
    redAttempts:proofs.flatMap(p => p.redAttempts), blueAttempts:proofs.flatMap(p => p.blueAttempts) },c.arm.checks,c.live);
  const finished = c.api.now();
  const omega = jobs.reduce((totals,job) => {
    const counts = job.receipt?.omega;
    if (counts) { totals.journaled += counts.journaled; totals.replayed += counts.replayed; totals.total += counts.total; }
    return totals;
  },{ total:0, journaled:0, replayed:0 });
  const evidence = selected.receipt && metrics(selected.receipt.proof,c.arm.checks,c.live);
  const row:Observation = { ...selected.plan, ...signals, trialId:c.trialId, policy:c.arm.policy, scenario:c.scenario.name,
    before:count(c.arm.checks), after:count(checks), finished, elapsedMs:Math.max(0,finished-c.started),
    reproduced:red.some(job => job.record.outcome === 'reproduced' || job.record.outcome === 'duplicate'),
    improved:!!winner, candidate:selected.receipt?.candidate ?? null, snapshot:selected.receipt?.proof.score?.digest ?? null,
    falsePositive:red.some(job => job.receipt?.proof.observed?.probe === 'passed') && !red.some(job => job.receipt?.proof.reproduced),
    suiteFailure:evidence?.suiteFailure ?? false, regressions:evidence?.regressions ?? 0, omega };
  return { row, checks, files:winner?.receipt?.files ?? c.arm.files, records, keys };
}

export type Receipt = { proof:Proof; candidate:string|null; files:Snapshot; omega:Observation['omega'] };
type Job = { record:WorkerRecord; plan:Plan; receipt?:Receipt };
type WorkerContext = Pick<Context,'api'|'arm'|'scenario'|'directory'|'image'|'deadline'|'live'|'ledger'>;
export async function executeAssignment(c:WorkerContext, assignment:Allocation, record:WorkerRecord, workspace:{ root:string; revision:string }):Promise<Receipt> {
  const { api, arm, scenario, directory, image, deadline } = c;
  const project = api.inspectProject(workspace.root);
  if (project.revision !== workspace.revision || canonical(project.sources) !== canonical(arm.files) ||
      project.tests['tests/cart.test.ts'] !== scenario.suite) throw Error('Worker workspace changed');
  const { plan, finding } = assignment;
  const requirements = `${scenario.requirements} Assigned module: src/${record.module}.ts.`;
  const result = await api.runProjectShift({ ...workers(plan, { history:arm.local },c.live,scenario.cases,requirements,c.ledger?.worker(arm.policy,record.id)),
    directory, image, shiftId:record.id, revision:workspace.revision, authorizedTarget:workspace.root,
    requirements, publicDemo:files => api.publicChecks(image,files,undefined,scenario.cases),
    publicTask:finding ? { role:'blue', finding, deadline } : { role:'red', deadline } });
  const proof = result.demo!;
  const files = patchedSources(project,proof.patch);
  if (proof.score && (!proof.patch || result.candidate !== proof.patch.digest ||
      digest(canonical(files)) !== proof.score.digest || proof.score.checks.length !== arm.checks.length)) throw Error('Unrelated score');
  const { total, journaled, replayed } = result.omega;
  return { proof, files, candidate:result.candidate, omega:{ total, journaled, replayed } };
}

// Drain the whole wave before changing arm state, closing Omega, or starting another group.
async function batch(c:Context, records:WorkerRecord[], assignments:Allocation[]):Promise<Job[]> {
  const jobs = await Promise.allSettled(assignments.map(async (assignment,slot):Promise<Job> => {
    const { plan, reason, finding } = assignment;
    const id = `${c.trialId}-${finding ? 'b' : 'r'}${slot}`;
    const { record, workspace } = await c.checkpoint(`spawn-${id}`, () => {
      const spawned = c.api.now();
      const task = finding ? { role:'blue', strategy:plan.blue } as const : { role:'red', strategy:plan.red } as const;
      const record:WorkerRecord = { ...task, id, trialId:c.trialId, index:plan.index, module:moduleFor(plan.index), reason, spawned };
      if (spawned >= c.deadline) return { record, workspace:null };
      const { root, revision } = c.api.createStore(c.arm.files,c.scenario.suite);
      return { record, workspace:{ root, revision } };
    });
    records.push(record);
    c.update(records);
    const dispatched = await c.checkpoint(`dispatch-${id}`, () => {
      const at = c.api.now();
      return workspace && at < c.deadline ? at : null;
    });
    if (dispatched !== null) record.dispatched = dispatched;
    c.update(records);
    const done = await c.checkpoint(`finish-${id}`, async () => {
      let receipt:Receipt | undefined;
      if (workspace && dispatched !== null && c.api.now() < c.deadline) {
        try { receipt = await executeAssignment(c,assignment,record,workspace); }
        catch { /* Never expose diagnostics or retry an ambiguous external effect. */ }
      }
      return { receipt, at:c.api.now() };
    });
    const job = { plan, record, receipt:done.receipt };
    record.finished = done.at;
    record.outcome = classify(c,job);
    if (record.outcome === 'verified') record.gain = count(done.receipt!.proof.score!.checks) - count(c.arm.checks);
    c.update(records);
    return job;
  }));
  return jobs.map(result => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
}

export function classify(c:Pick<Context,'arm'|'live'>, job:Job):WorkerRecord['outcome'] {
  const proof = job.receipt?.proof;
  if (!proof) return job.record.dispatched === undefined ? 'budget' : 'failed';
  if (metrics(proof,c.arm.checks,c.live).review) return 'review';
  if (job.record.role === 'red') return proof.reproduced && proof.finding ? 'reproduced' : 'unconfirmed';
  if (!proof.reproduced || !proof.score || !proof.verified?.build || !proof.verified.regressions || proof.verified.probe !== 'passed') return 'rejected';
  return gain(c.arm.checks,proof.score.checks,job.plan.index) ? 'verified' : 'rejected';
}
