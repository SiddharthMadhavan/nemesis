import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runOmegaDurableTaskEpoch, SqliteOmegaDurableTaskJournalStore,
  type OmegaDurableTaskStepDefinition } from '@future-agi/omega-core';
import { z } from 'zod';
import { coordinate } from './analysis.js';
import { Attempt, Digest, Gate, Id } from './contracts.js';
import { checkProject } from './docker.js';
import { canonical, evaluationLeaseMs, type Snapshot, type Score } from './evaluation.ts';
import { inspectProject, patchedSources, propose, publicText } from './project.js';
import { digest } from './target.js';
import { Edits, Findings, Probe, type Tirion } from './tirion.js';

const repo = 'SiddharthMadhavan/nemesis-testbed';
const projectKey = 'SiddharthMadhavan_nemesis-testbed';
const check = z.strictObject({ build: z.boolean(), regressions: z.boolean(),
  probe: z.enum(['assertion', 'passed', 'error']), fingerprint: Digest.nullable() });
const analysis = z.strictObject({ gate: Gate, revision: z.string().regex(/^[0-9a-f]{40}$/).optional(),
  pullRequest: z.int().positive().optional(), runId: z.int().positive().optional(),
  analysisDate: z.string().min(1).optional(), analysisId: z.string().min(1).optional() });
const receipt = <T>(schema: z.ZodType<T>) => z.strictObject({
  attempts: z.array(Attempt).min(1).max(2), output: schema.nullable(),
}).refine(r => !r.output || (r.attempts.at(-1)?.exit === 0 && r.attempts.at(-1)?.error === null));
const uncertain = { attempts: [{ exit: null, durationMs: 0, error: 'uncertain' }], output: null };
const aggregate = z.strictObject({ digest: Digest, total: z.int().min(15).max(20), passed: z.int().min(0) })
  .refine(value => value.passed <= value.total);
const verdict = z.strictObject({ disposition: z.enum(['accepted', 'human-review', 'rejected']),
  candidate: Digest.nullable(), cloud: analysis.nullable() });

type Finding = { probe:string; fingerprint:string };
type Options = {
  shiftId: string; directory: string; authorizedTarget: string; revision: string; requirements: string; image: string;
  red: Pick<Tirion, 'discoverProject'>; blue: Pick<Tirion, 'repairProject' | 'sonarReview'>;
  publishDraft?: { githubToken: string; sonarToken?: string };
  evaluate?: (files: Snapshot) => Promise<Score>;
  publicDemo?: (files: Snapshot) => Promise<{ digest: string; checks: boolean[] }>;
  publicTask?: { deadline:number } & ({ role:'red' } | { role:'blue'; finding:Finding });
};

const defaultServices = { checkProject, coordinate };

/** Separate evidence and task namespace: score experiments never change format or permissions. */
export async function runProjectShift(options: Options, services = defaultServices) {
  const id = Id.parse(options.shiftId);
  const task = options.publicTask;
  if (task && (!options.publicDemo || !Number.isSafeInteger(task.deadline))) throw Error('Expected bounded public worker');
  const supplied = task?.role === 'blue' ? task.finding : undefined;
  const expired = () => task && Date.now() >= task.deadline;
  if (options.publicDemo && (options.evaluate || options.publishDraft)) throw Error('Public demo cannot publish or use private scores');
  const project = inspectProject(options.authorizedTarget);
  if (project.revision !== options.revision) throw new Error('Unapproved baseline');
  const requirements = publicText(options.requirements);
  const identity = digest(JSON.stringify([project.root, project.fingerprint, requirements, options.image,
    options.publishDraft ? [repo, projectKey] : null, ...(options.evaluate ? ['operator-v1'] : []), ...(options.publicDemo ? ['public-v1'] : []), ...(task ? [task] : [])]));
  mkdirSync(options.directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(options.directory, 'projects.sqlite'));
  let journal: SqliteOmegaDurableTaskJournalStore | undefined;
  try {
    db.exec(`PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS shifts (id TEXT PRIMARY KEY, identity TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS claims (operation TEXT PRIMARY KEY, shift TEXT, at TEXT);
      CREATE TABLE IF NOT EXISTS results (shift TEXT, stage TEXT, output TEXT NOT NULL, at TEXT, PRIMARY KEY(shift,stage));`);
    db.prepare('INSERT OR IGNORE INTO shifts VALUES(?,?)').run(id, identity);
    if (!db.prepare('SELECT 1 FROM shifts WHERE id=? AND identity=?').get(id, identity)) throw new Error('Shift binding changed');
    const claim = (key: string) => db.prepare('INSERT OR IGNORE INTO claims VALUES(?,?,?)')
      .run(key, id, new Date().toISOString()).changes === 1;
    const intact = () => inspectProject(project.root).fingerprint === project.fingerprint;
    const steps: OmegaDurableTaskStepDefinition[] = [];
    function stage<T>(name: string, schema: z.ZodType<T>, work: () => unknown, dispatch = false) {
      const row = () => db.prepare('SELECT output FROM results WHERE shift=? AND stage=?').get(id, name);
      const read = () => schema.parse(JSON.parse(String(row()?.output)));
      steps.push({ stepKind: 'activity', stepId: name, handler: async () => {
        if (!row()) {
          const value = schema.parse(dispatch && !claim(`worker:${id}:${name}`) ? uncertain : await work());
          db.prepare('INSERT INTO results VALUES(?,?,?,?)').run(id, name, JSON.stringify(value), new Date().toISOString());
        }
        // Omega stores a content reference; the local result row owns the full evidence.
        return { result: digest(JSON.stringify(read())) };
      } });
      return read;
    }
    stage('snapshot', z.object({ revision: z.string(), fingerprint: Digest, image: z.string(), requirements: z.string() }),
      () => ({ revision: project.revision, fingerprint: project.fingerprint, image: options.image, requirements }));
    // Competing Blue jobs independently replay the exact probe in fresh guests, not the Red model call.
    const discovery = supplied ? undefined : stage('discover', receipt(Probe), () => expired() ? uncertain :
      options.red.discoverProject(project.sources, project.tests, requirements), true);
    const probe = () => supplied ? Probe.parse({ probe:supplied.probe }).probe : discovery?.().output?.probe;
    const run = (patch: ReturnType<typeof propose> | null) => services.checkProject(project, patch, probe()!, options.image);
    const baseline = stage('observe', check.nullable(), () => probe() ? run(null) : null);
    const reproduce = stage('reproduce', check.nullable(), () => baseline()?.probe === 'assertion' ? run(null) : null);
    function reproduced() {
      const a = baseline(), b = reproduce();
      return a?.build && a.regressions && a.probe === 'assertion' && a.fingerprint && b?.build && b.regressions &&
        b.probe === 'assertion' && b.fingerprint === a.fingerprint && (!supplied || supplied.fingerprint === a.fingerprint);
    }
    function round(index: number, feedback?: () => { findings: z.infer<typeof Findings>; files: Record<string, string> } | null) {
      const repair = stage(`repair-${index}`, receipt(Edits).nullable(), () => {
        const advice = feedback?.() ?? null;
        if (task?.role === 'red' || !reproduced() || (feedback && !advice) || !intact()) return null;
        if (expired() || !claim(`worker:${id}:repair-${index}`)) return uncertain;
        return options.blue.repairProject(project.sources, probe()!, advice?.findings ?? null, undefined, advice?.files);
      });
      const patch = stage(`patch-${index}`, z.strictObject({ files: z.record(z.string(), z.string()), diff: z.string(), digest: Digest }).nullable(), () => {
        const output = repair()?.output;
        if (!output) return null;
        try { return propose(project, output.edits); } catch { return null; }
      });
      const verified = stage(`verify-${index}`, check.nullable(), () => patch() ? run(patch()) : null);
      function local() {
        const result = verified();
        return reproduced() && result?.build && result.regressions && result.probe === 'passed' && result.fingerprint === null;
      }
      const cloud = stage(`analysis-${index}`, analysis.nullable(), () => {
        const candidate = patch();
        if (!candidate || !local() || !options.publishDraft || !intact()) return null;
        patchedSources(project, candidate);
        return services.coordinate({ ...options.publishDraft, repo, project: projectKey, baseSha: project.revision,
          digest: candidate.digest, files: candidate.files, claim });
      });
      return { repair, patch, local, cloud, verified };
    }
    const first = round(1);
    const review = stage('advice', receipt(Findings).nullable(), () => {
      const prior = first.cloud();
      if (prior?.gate !== 'failed' || !prior.pullRequest || !prior.revision || !prior.runId || !prior.analysisDate) return null;
      if (!claim(`worker:${id}:advice`)) return uncertain;
      return options.blue.sonarReview(projectKey, prior.pullRequest);
    });
    const second = round(2, () => {
      const findings = review()?.output;
      return findings?.gate === 'ERROR' && findings.issues.length ? { findings, files: first.patch()!.files } : null;
    });
    const demo = options.publicDemo && stage('public-score', z.strictObject({ digest: Digest,
      checks: z.array(z.boolean()).length(16) }).nullable(), async () => {
      const patch = first.patch();
      if (!patch || !first.local() || !intact()) return null;
      const sources = patchedSources(project, patch);
      const result = await options.publicDemo!(sources);
      if (result.digest !== digest(canonical(sources))) throw Error('Score does not match candidate');
      return result;
    });
    const evaluation = options.evaluate && stage('evaluate', aggregate.nullable(), async () => {
      const current = second.patch() ? second : first;
      const candidate = current.patch();
      if (!candidate || !current.local() || !intact() || !claim(`operator:${id}`)) return null;
      const sources = patchedSources(project, candidate);
      try {
        const score = aggregate.parse(await options.evaluate!(sources));
        return score.digest === digest(canonical(sources)) ? score : null;
      } catch { return null; }
    });
    const decide = stage('decide', verdict, () => {
      const current = second.patch() ? second : first;
      const cloud = current.cloud();
      const candidate = current.patch()?.digest ?? null;
      const matches = cloud?.gate === 'passed' && cloud.revision && cloud.runId && cloud.pullRequest && cloud.analysisDate;
      const score = evaluation?.();
      const independent = !evaluation || (score && score.passed === score.total);
      const disposition = matches && candidate && independent && current.local() && intact() ? 'accepted' :
        cloud?.gate === 'failed' ? 'rejected' : 'human-review';
      return { disposition, candidate, cloud };
    });
    journal = await SqliteOmegaDurableTaskJournalStore.open(join(options.directory, 'project-omega.sqlite'));
    const result = await runOmegaDurableTaskEpoch({ journal, steps, taskId: digest(`project:${id}`),
      epochId: options.publicDemo ? 'public-v1' : options.evaluate ? 'project-operator-v1' : 'project-v1',
      claimLeaseMs: options.evaluate || demo ? evaluationLeaseMs : 300_000 });
    if (result.status !== 'succeeded') throw new Error('Incomplete project shift; resume using the same ID and evidence');
    return { id, revision: project.revision, ...decide(), ...(evaluation ? { evaluation: evaluation() } : {}),
      ...(demo ? { demo: { reproduced: !!reproduced(), patch: first.patch(), score: demo(),
        ...(task?.role === 'red' && reproduced() ? { finding:{ probe:probe()!, fingerprint:baseline()!.fingerprint! } } : {}),
        observed: baseline(), verified: first.verified(), redAttempts: discovery?.().attempts ?? [], blueAttempts: first.repair()?.attempts ?? [],
        uncertain: [discovery?.(), first.repair()].some(r => r?.attempts.some(a => a.error === 'uncertain')) } } : {}),
      omega: result.counts };
  } finally {
    journal?.close();
    db.close();
  }
}
