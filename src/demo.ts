import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { createStore, examples, publicChecks, regression, rules, store } from '../fixtures/store.js';
import { canonical, shiftMs, type Snapshot } from './evaluation.js';
import { digest } from './target.js';
import { Id } from './contracts.js';
import { inspectProject, patchedSources } from './project.js';
import { runProjectShift } from './project-shift.js';
import { Tirion } from './tirion.js';
import type { PublicCase } from '../fixtures/store.js';
import type { MeterFactory } from './endurance.js';

const reds = ['boundaries', 'money'] as const;
const blues = ['comparisons', 'rounding'] as const;
type Red = typeof reds[number];
type Blue = typeof blues[number];
export type Trial = { red: Red; blue: Blue; index: number; reproduced: boolean; improved: boolean };
type Pending = Pick<Trial, 'red' | 'blue' | 'index'> & { root: string; revision: string };
type State = { binding: string; deadline: number; files: Snapshot; checks: boolean[]; history: Trial[];
  pending?: Pending; next: number; stopped?: string };

// Explore untried arms, then favor observed successes with a diminishing exploration bonus.
function select<T extends string>(choices: readonly T[], trials: Trial[], role: 'red' | 'blue') {
  const priority = (arm: T) => {
    const past = trials.filter(row => row[role] === arm && (role === 'red' || row.reproduced));
    if (!past.length) return Infinity;
    const wins = past.filter(row => role === 'red' ? row.reproduced : row.improved).length;
    return wins / past.length + Math.sqrt(Math.log(trials.length + 1) / past.length);
  };
  return choices.reduce((best, arm) => priority(arm) > priority(best) ? arm : best);
}

export function choose(checks: boolean[], history: Trial[], offlineSources?: Snapshot, local = history, repairs = history) {
  const groups = { boundaries: [0,1,2,3,4,5,6,7,12,13,14,15], money: [8,9,10,11] };
  const available = reds.filter(arm => groups[arm].some(i => !checks[i]));
  if (!available.length) return null;
  const red = select(available, history, 'red');
  const attempts = (i: number) => local.filter(t => t.index === i).length;
  const index = groups[red].filter(i => !checks[i]).sort((a,b) => attempts(a) - attempts(b))[0];
  const same = repairs.filter(t => t.red === red);
  const ranked = red === 'money' ? [...blues].reverse() : blues;
  const eligible = ranked.filter(arm => !offlineSources || mutation(offlineSources, arm, index, 0));
  if (!eligible.length) throw Error('No eligible offline repair');
  const blue = select(eligible, same, 'blue');
  return { red, blue, index };
}

export function gain(before: boolean[], after: boolean[], index: number) {
  return before.length === examples.length && after.length === before.length && !before[index] && after[index] &&
    before.every((passed, i) => !passed || after[i]);
}

export function demoProbe(index: number, cases:PublicCase[] = examples) {
  const { request, fields, status } = cases[index];
  return `import {test,expect} from 'vitest';
import {buildApp} from '../src/app.js';
test('checkout contract',async () => {
  const app = buildApp();
  try {
    const response = await app.inject(${JSON.stringify(request)});
    expect(response.statusCode).toBe(${status});
    ${typeof request.payload.coupon === 'boolean' ? `expect(response.json()).toMatchObject(${JSON.stringify(fields)});` :
      `for (const [key,value] of Object.entries(${JSON.stringify(fields)})) expect(response.json()[key]).toBe(value);`}
  } finally { await app.close(); }
});`;
}

// Offline rehearsal uses generic single-token mutations, not a reference implementation.
export function mutation(files: Snapshot, strategy: Blue, index: number, attempt: number, cases:PublicCase[] = examples) {
  const candidates: {path: string; source: string}[] = [];
  const { request,status } = cases[index];
  const commerce = typeof request.payload.coupon === 'number';
  const settlement = commerce ? index >= 12 : !!request.payload.refund;
  const focus = index < 4 ? 'inventory' : settlement ? 'orders' : 'pricing';
  const paths = Object.keys(files).sort((a,b) => Number(b.includes(focus)) - Number(a.includes(focus)));
  for (const path of paths) {
    const text = files[path];
    const rounding = commerce ? /Math\.(?:floor|ceil|round)\(/g : /Math\.(?:floor|ceil)\(/g;
    const pattern = strategy === 'comparisons' ? / (?:<=|>=|<|>) /g : rounding;
    for (const match of text.matchAll(pattern)) {
      const op = match[0];
      const toggle = op.includes('=') ? op.replace('=', '') : op.trimEnd() + '= ';
      // On rejected requests also try strict validation instead of a one-sided guard.
      const comparisons = commerce && status >= 400 ? [' !== ',toggle] : [toggle];
      const replacements = strategy === 'comparisons' ? comparisons : [op === 'Math.round(' ? 'Math.floor(' : 'Math.round('];
      for (const replacement of replacements) {
        candidates.push({ path, source: text.slice(0, match.index) + replacement + text.slice(match.index + op.length) });
      }
    }
  }
  return candidates[attempt % candidates.length];
}

export function workers(plan: Pick<Trial, 'index' | 'red' | 'blue'>, state: Pick<State, 'history'>, live: boolean,
  cases:PublicCase[] = examples, requirementsText = rules, meter?:MeterFactory) {
  const attempts = [{ durationMs: 0, exit: 0, error: null }];
  const red = { async discoverProject() { return { attempts, output: { probe: demoProbe(plan.index, cases) } }; } };
  const previous = state.history.filter(row => row.reproduced && row.blue === plan.blue && row.index === plan.index).length;
  const sonarReview = async (): Promise<never> => { throw Error('Public demo has no Cloud gate'); };
  const blue = { sonarReview, async repairProject(files: Snapshot) {
    const edit = mutation(files, plan.blue, plan.index, previous, cases);
    return { attempts, output: edit ? { edits: [edit] } : null };
  } };
  if (!live) return { red, blue };
  const env = process.env;
  const discovery = new Tirion({ profile: env.NEMESIS_RED_PROFILE, model: env.NEMESIS_RED_MODEL },undefined,meter?.('red'));
  const repair = new Tirion({ profile: env.NEMESIS_BLUE_PROFILE, model: env.NEMESIS_BLUE_MODEL },undefined,meter?.('blue'));
  return {
    red: { discoverProject: (sources: Snapshot, tests: Snapshot, requirements: string) =>
      discovery.discoverProject(sources, tests, `${requirements} Focus on ${plan.red}. Test this exact request: ${JSON.stringify(cases[plan.index].request)}.`) },
    blue: { sonarReview, repairProject: (sources: Snapshot, probe: string) =>
      repair.repairProject(sources, `// Strategy: inspect ${plan.blue}. ${requirementsText}\n${probe}`, null) },
  };
}

export type DemoOptions = { id: string; image: string; directory: string; live: boolean; once: boolean };
const runtime = { createStore, inspectProject, publicChecks, runProjectShift, now: Date.now,
  wait: (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)) };

export async function runDemo(options: DemoOptions, api = runtime) {
  const { image, directory, live, once } = options;
  const id = Id.max(40).parse(options.id);
  if (!/^sha256:[0-9a-f]{64}$/.test(image)) throw Error('Expected immutable image ID');
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, 'demo.sqlite'));
  const binding = digest(JSON.stringify(['demo-v1', image, live, store, regression, examples, rules]));
  try {
    db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, state TEXT NOT NULL)');
    const row = db.prepare('SELECT state FROM sessions WHERE id=?').get(id);
    let state: State;
    if (row) {
      state = JSON.parse(String(row.state));
      if (state.binding !== binding) throw Error('Demo binding changed');
    } else {
      const initial = await api.publicChecks(image, store);
      if (initial.digest !== digest(canonical(store)) || initial.checks.length !== examples.length) throw Error('Invalid baseline');
      state = { binding, deadline: api.now() + shiftMs, files: store, checks: initial.checks, history: [], next: 0 };
      db.prepare('INSERT INTO sessions VALUES (?,?)').run(id, JSON.stringify(state));
    }
    let saved = JSON.stringify(state);
    function save() {
      const value = JSON.stringify(state);
      if (db.prepare('UPDATE sessions SET state=? WHERE id=? AND state=?').run(value, id, saved).changes !== 1) throw Error('Concurrent run');
      saved = value;
    }
    while (!state.stopped) {
      if (api.now() >= state.deadline || state.history.length >= 64) {
        state.stopped = state.pending ? 'human-review' : 'budget';
        break;
      }
      if (!state.pending) {
        const choice = choose(state.checks, state.history, live ? undefined : state.files);
        if (!choice) { state.stopped = 'solved'; break; }
        if (state.next > api.now() && !once) {
          await api.wait(Math.min(state.next,state.deadline) - api.now());
          continue;
        }
        const { root, revision } = api.createStore(state.files);
        state.pending = { ...choice, root, revision };
        save();
      }
      const plan = state.pending;
      const project = api.inspectProject(plan.root);
      if (project.revision !== plan.revision || canonical(project.sources) !== canonical(state.files)) throw Error('Snapshot changed');
      const shiftId = `${id}-${state.history.length}`;
      const result = await api.runProjectShift({ ...workers(plan, state, live), shiftId, directory, image, requirements: rules,
        authorizedTarget: project.root, revision: project.revision, publicDemo: files => api.publicChecks(image, files) });
      const proof = result.demo!;
      const improved = !!(!proof.uncertain && proof.patch && proof.score && proof.reproduced && gain(state.checks, proof.score.checks, plan.index));
      if (improved) {
        const next = patchedSources(project, proof.patch);
        if (digest(canonical(next)) !== proof.score!.digest) throw Error('Candidate digest mismatch');
        state.files = next;
        state.checks = proof.score!.checks;
      }
      const { red, blue, index } = plan;
      state.history.push({ red, blue, index, reproduced: proof.reproduced, improved });
      delete state.pending;
      if (proof.uncertain) state.stopped = 'human-review';
      if (state.checks.every(Boolean)) state.stopped = 'solved';
      state.next = api.now() + 6 * 60_000;
      save();
      if (once) break;
    }
    save();
    return { id, mode: live ? 'tirion' : 'offline', benchmark: 'public-demo', status: state.stopped ?? 'paused',
      deadline: new Date(state.deadline).toISOString(), passed: state.checks.filter(Boolean).length, total: state.checks.length,
      history: state.history, cloud: 'not-submitted' };
  } finally { db.close(); }
}
