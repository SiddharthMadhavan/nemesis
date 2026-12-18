import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { runOmegaDurableTaskEpoch, SqliteOmegaDurableTaskJournalStore } from '@future-agi/omega-core';
import { calibration, commerce } from '../fixtures/commerce.js';
import { scenarioId, scenarios, type Scenario } from '../fixtures/portfolio.js';
import { createStore, publicChecks } from '../fixtures/store.js';
import { attemptLimit, Endurance } from './endurance.js';
import { Id } from './contracts.js';
import { gain, workers } from './demo.js';
import { defaultHours, hourMs, shiftHours } from './portfolio-limits.js';
import { canonical, type Snapshot } from './evaluation.js';
import { inspectProject, patchedSources } from './project.js';
import { runProjectShift } from './project-shift.js';
import { planTrial, policies, type Policy, type Plan } from './strategy.js';
import { digest } from './target.js';
import { metrics, publishDashboard, summarize, type Observation } from './telemetry.js';

import { pooledVerification } from './guest-pool.js';
import { projection, runPipeline, type Context } from './pipeline.js';
import type { Verification } from './revalidate.js';
import { allocate, teamWave } from './teams.js';
import { teamLimits, type Limits, type TeamRecord, type WorkerRecord } from './team-telemetry.js';

type Options = { directory:string; id:string; image:string; live:boolean; rehearsal:boolean; team?:Partial<Limits>; maxAttempts?:number; calibration?:boolean; legacy?:boolean; pipeline?:boolean; queueCapacity?:number; hours?:number };
const runtime = { now:Date.now, createStore, inspectProject, runProjectShift, publicChecks, scenarios:commerce };
type Runtime = typeof runtime & Pick<Verification,'checkProject'>;
type Arm = { policy:Policy; files:Snapshot; checks:boolean[]; local:Observation[] };
const count = (checks:boolean[]) => checks.filter(Boolean).length;

// Each decision has its own stable epoch. Reconstruct from immutable receipts, not the dashboard.
export function portfolioCheckpoints(journal: SqliteOmegaDurableTaskJournalStore, id:string, observed?:(key:string) => void) {
  return async function checkpoint<T>(epochId:string, work:() => T | Promise<T>): Promise<T> {
    const receipt = await runOmegaDurableTaskEpoch({ taskId:digest(`portfolio:${id}`), epochId, journal,
      claimLeaseMs: 25 * 60_000, steps:[{ stepKind:'activity', stepId:'record', handler:async () => {
        const payload = JSON.stringify(await work());
        return { result:{ payload, hash:digest(payload) } };
      } }] });
    const result = receipt.steps[0]?.result;
    if (receipt.status !== 'succeeded' || !result || typeof result !== 'object' || Array.isArray(result) ||
        typeof result.payload !== 'string' || digest(result.payload) !== result.hash) {
      throw Error(`Incomplete portfolio checkpoint ${epochId}; preserve the journal and resume the same ID`);
    }
    observed?.(epochId);
    return JSON.parse(result.payload) as T;
  };
}

async function execute(api:Runtime, options:Options, scenario:Scenario, arm:Arm, plan:Plan,
  pending:{root:string; revision:string; started:number}, trialId:string, ledger:Endurance) {
  const { image, directory, live } = options;
  const project = api.inspectProject(pending.root);
  if (project.revision !== pending.revision || canonical(project.sources) !== canonical(arm.files) ||
      project.tests['tests/cart.test.ts'] !== scenario.suite) throw Error('Portfolio snapshot changed');
  const result = await api.runProjectShift({ ...workers(plan, { history:arm.local }, live, scenario.cases, scenario.requirements,ledger.worker(arm.policy,trialId)),
    shiftId:trialId, directory, image, authorizedTarget:project.root, revision:project.revision,
    requirements:scenario.requirements, publicDemo: files => api.publicChecks(image, files, undefined, scenario.cases) });
  const proof = result.demo!;
  const signals = metrics(proof, arm.checks, live);
  const improved = !!(!signals.review && proof.reproduced && proof.patch && proof.score &&
    gain(arm.checks, proof.score.checks, plan.index));
  const files = improved ? patchedSources(project, proof.patch) : arm.files;
  const checks = improved ? proof.score!.checks : arm.checks;
  if (improved && digest(canonical(files)) !== proof.score!.digest) throw Error('Unrelated score');
  const finished = api.now();
  const row:Observation = { ...plan, ...signals, reproduced:proof.reproduced, improved, scenario:scenario.name,
    policy:arm.policy, trialId, elapsedMs:Math.max(0,finished - pending.started), finished,
    omega:{ journaled:result.omega.journaled, replayed:result.omega.replayed, total:result.omega.total },
    before:count(arm.checks), after:count(checks), candidate:result.candidate, snapshot:proof.score?.digest ?? null };
  return { files, checks, row };
}

function gitRevision() {
  try {
    const sha = execFileSync('git',['rev-parse','--verify','HEAD^{commit}'],{
      cwd:new URL('../',import.meta.url),encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:5000,
    }).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  } catch { return null; }
}

export async function runPortfolio(options:Options, api:Runtime = runtime) {
  const { directory, image, live, rehearsal } = options;
  const id = Id.max(40).parse(options.id);
  if (!/^sha256:[0-9a-f]{64}$/.test(image)) throw Error('Expected immutable image ID');
  const hours = shiftHours(options.hours === undefined ? defaultHours : options.hours);
  if (rehearsal && options.hours !== undefined) throw Error('Shift hours require a full portfolio shift');
  const asyncMode = !!options.pipeline;
  if (asyncMode && (options.legacy || options.calibration)) throw Error('Pipeline uses its own calibration and catalogue');
  if (!asyncMode && options.queueCapacity !== undefined) throw Error('Queue capacity requires pipeline mode');
  const selected = options.calibration || (asyncMode && rehearsal && api === runtime) ? [calibration.scenario] :
    api === runtime && (options.legacy || rehearsal) ? scenarios : api.scenarios;
  const catalogue = selected.map(scenarioId);
  const routes = live ? ['RED_PROFILE','RED_MODEL','BLUE_PROFILE','BLUE_MODEL'].map(k => process.env[`NEMESIS_${k}`]) : [];
  const limits = asyncMode ? {red:3,blue:3,...options.team} : options.team;
  const team:TeamRecord | undefined = limits === undefined ? undefined : { limits:teamLimits.parse(limits), workers:[] };
  const capacity = options.queueCapacity ?? 2*(team?.limits.blue ?? 1);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 16) throw Error('Invalid queue capacity');
  const maximum = attemptLimit.parse(options.maxAttempts ?? (options.calibration || (asyncMode && rehearsal) ? 16 : 320));
  if (options.calibration && (!rehearsal || options.legacy || team?.limits.red !== 2 || team.limits.blue !== 2 || maximum !== 16)) {
    throw Error('Calibration requires one 2x2 team rehearsal and a 16-attempt ceiling');
  }
  // Bind the effective default too, without changing historical four-policy identities.
  const budgeted = asyncMode || options.maxAttempts !== undefined || options.calibration || selected === commerce;
  const binding = digest(JSON.stringify(['portfolio-v1', catalogue, image, live, routes, rehearsal, ...(team ? ['teams-v1', team.limits] : []),
    ...(asyncMode ? ['pipeline-v1',capacity] : []),
    ...(budgeted ? ['attempts-v1',maximum,!!options.calibration] : []),
    ...(hours === defaultHours ? [] : ['hours-v1',hours])]));
  mkdirSync(directory, { recursive:true });
  const file = join(directory, 'portfolio-omega.sqlite');
  const journal = await SqliteOmegaDurableTaskJournalStore.open(file);
  let evidence:Endurance | undefined;
  let latest:string|null = null;
  const checkpoint = portfolioCheckpoints(journal,id,key => { latest = key; });
  try {
    const commit = api === runtime ? gitRevision() : null;
    const start = await checkpoint<{ binding:string; at:number; deadline?:number; commit?:string|null }>('start', () => {
      const at = api.now();
      return { binding, at, deadline:at+hours*hourMs, commit };
    });
    // Older six-hour journals persisted only the start. Never move their deadline on restart.
    const deadline = start.deadline ?? start.at+defaultHours*hourMs;
    if (start.binding !== binding || deadline !== start.at+hours*hourMs) throw Error('Portfolio binding changed');
    const ledger = new Endurance(file,id,maximum,api.now,deadline);
    evidence = ledger;
    ledger.start(start.at,binding,{mode:live ? 'tirion' : 'offline',rehearsal,image,...team?.limits,
      capacity:asyncMode ? capacity : undefined,commit:start.commit ?? null});
    const history:Observation[] = [];
    const results: { scenario:string; id:string; policy:Policy; initial:number; passed:number; trials:number }[] = [];
    let pipeline:Context | undefined;
    const dashboard = (status:string, at:number, active?:{ scenario:string; policy:Policy; trialId:string; plan:Plan }, wave:WorkerRecord[] = []) => {
      if (active) ledger.wave(active.policy,wave);
      else if (status !== 'running') ledger.stop(status,at);
      const data = { version:1, id, mode:live ? 'tirion' : 'offline', rehearsal, status, cloud:'not-submitted',
        ...(budgeted && { budget:{ maximum, adaptive:ledger.spent('adaptive'), fixed:ledger.spent('fixed') } }),
        started:start.at, deadline, elapsedMs:Math.max(0,at - start.at), active, results, history, comparison:summarize(history,team?.workers),
        ...(pipeline && {pipeline:projection(pipeline)}),
        ...(team && { team:{ limits:team.limits, workers:[...team.workers,...wave] } }) };
      // The dashboard is an observer, never the checkpoint authority.
      try { publishDashboard(directory,id,data); } catch { console.warn('Dashboard snapshot unavailable'); }
      return data;
    };
    if (asyncMode && team) {
      const context:Context = { id,api:pooledVerification(api),checkpoint,capacity,team,history,ledger,live,rehearsal,image,directory,deadline,
        catalogue,scenarios:selected,lanes:[],tickets:new Map(),transfers:[],review:false };
      pipeline = context;
      ledger.observe(commit,() => {
        const open = [...context.tickets.values()];
        return {scenarios:[...new Set(open.map(t => t.pending.scenario))],
          queueDepth:open.filter(t => t.transfer && !t.transfer.consumers.length).length,checkpoint:latest};
      },api === runtime);
      const publish = (status:string,at:number) => {
        while (results.length < context.lanes.length) results.push(context.lanes[results.length].result);
        return dashboard(status,at);
      };
      const end = await runPipeline(context,at => publish('running',at));
      return publish(end.status,end.at);
    }
    for (const [s,scenario] of selected.entries()) {
      const baseline = await checkpoint(`baseline-${s}`, async () => {
        if (api.now() >= deadline) return null;
        const score = await api.publicChecks(image,scenario.sources,undefined,scenario.cases);
        if (score.digest !== digest(canonical(scenario.sources)) || score.checks.length !== scenario.cases.length) throw Error('Invalid baseline');
        ledger.baseline(scenario.name,catalogue[s],count(score.checks));
        return score.checks;
      });
      if (!baseline) return dashboard('budget',deadline);
      const prior = history.filter(row => row.policy === 'adaptive');
      const findings = { adaptive:new Set<string>(), fixed:new Set<string>() };
      const arms:Arm[] = policies.map(policy => ({ policy, files:scenario.sources, checks:baseline, local:[] }));
      for (const arm of arms) results.push({ scenario:scenario.name, id:catalogue[s], policy:arm.policy,
        initial:count(baseline), passed:count(baseline), trials:0 });
      // Interleave equal opportunities; alternate first mover between scenarios.
      if (s % 2) arms.reverse();
      while (true) {
        let progressed = false;
        for (const arm of arms) {
          const allocation = team && allocate(team,arm,history,live,rehearsal && !options.calibration);
          const plan = allocation ? allocation.red[0]?.plan : planTrial(arm.policy, arm.checks, arm.local, prior, live ? undefined : arm.files);
          if (!plan) continue;
          const trialId = `${id}-${s}-${arm.policy}-${arm.local.length}`;
          const pending = await checkpoint(`plan-${trialId}`, () => {
            if (api.now() >= deadline) return null;
            const started = api.now();
            const slots = allocation ? allocation.red.length + allocation.blue : 2;
            if (live && !ledger.fits(arm.policy,slots)) return { stopped:started } as const;
            if (allocation) return { root:'', revision:'', plan, allocation, started };
            const { root, revision } = api.createStore(arm.files,scenario.suite);
            return { root, revision, plan, started };
          });
          if (!pending) return dashboard('budget',deadline);
          if (pending.stopped !== undefined) return dashboard('attempt-budget',pending.stopped);
          ledger.plan(trialId,arm.policy,scenario.name,pending.started);
          if (JSON.stringify(plan) !== JSON.stringify(pending.plan)) throw Error('Portfolio strategy drift');
          type Outcome = Awaited<ReturnType<typeof execute>> & Partial<Pick<Awaited<ReturnType<typeof teamWave>>, 'records' | 'keys'>>;
          const outcome = await checkpoint<Outcome | null>(`outcome-${trialId}`, async () => {
            if (api.now() >= deadline) return null;
            const active = { scenario:scenario.name, policy:arm.policy, trialId, plan };
            const update = (records:WorkerRecord[]) => dashboard('running',api.now(),active,records);
            update([]);
            if (team && pending.allocation) {
              return teamWave({ api, scenario, arm, team, trialId, directory, image, live, deadline, started:pending.started,
                checkpoint, seen:findings[arm.policy], update, ledger },pending.allocation);
            }
            return execute(api,options,scenario,arm,plan,pending,trialId,ledger);
          });
          if (!outcome) return dashboard('human-review',deadline);
          if (team && outcome.records && outcome.keys) {
            ledger.wave(arm.policy,outcome.records);
            team.workers.push(...outcome.records);
            outcome.keys.forEach(key => findings[arm.policy].add(key));
          }
          ledger.outcome(outcome.row);
          history.push(outcome.row);
          arm.local.push(outcome.row);
          arm.files = outcome.files;
          arm.checks = outcome.checks;
          const summary = results.find(entry => entry.id === catalogue[s] && entry.policy === arm.policy)!;
          summary.passed = count(arm.checks);
          summary.trials++;
          if (outcome.row.review) return dashboard('human-review',outcome.row.finished);
          progressed = true;
        }
        if (!progressed || rehearsal) break;
      }
      if (rehearsal) break;
    }
    const end = await checkpoint('end', () => api.now());
    return dashboard(rehearsal ? 'rehearsed' : 'exhausted',end);
  } finally { evidence?.close(); journal.close(); }
}
