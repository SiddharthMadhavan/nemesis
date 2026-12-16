import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { runOmegaDurableTaskEpoch, SqliteOmegaDurableTaskJournalStore,
  type JsonValue, type OmegaDurableTaskStepDefinition } from '@future-agi/omega-core';
import { z } from 'zod';
import { BlueShiftManager, Defect, Discovery, Experiment, Id, IndependentArbiter, NightShiftDirector,
  Repair, TestCase, VerificationResult, type Gate, type Stage } from './contracts.js';
import { decide, execute, generate, reproduce, verify } from './arbiter.js';
import { Ledger } from './ledger.js';
import { digest, inspect, intact } from './target.js';
import type { Tirion } from './tirion.js';

const observation = z.strictObject({ test: TestCase, actual: z.number().nullable() }).nullable();
const uncertain = { attempts: [{ exit: null, durationMs: 0, error: 'uncertain' }], output: null };

type Options = {
  shiftId: string;
  authorizedTarget: string;
  disposable: boolean;
  directory: string;
  red: Pick<Tirion, 'discover'>;
  blue: Pick<Tirion, 'repair'>;
  gate: (digest: string) => Promise<Gate>;
};

export async function runShift(options: Options) {
  const shiftId = Id.parse(options.shiftId);
  const snapshot = inspect(options.authorizedTarget);
  const identity = options.disposable ? 'disposable' : snapshot.root;
  const experiment = Experiment.parse({ shiftId, strategy: 'score-boundary-v1',
    experimentId: digest(`score-v1:${shiftId}`), fingerprint: digest(JSON.stringify([identity, snapshot.fingerprint])),
  });
  mkdirSync(options.directory, { recursive: true, mode: 0o700 });
  const ledger = new Ledger(join(options.directory, 'evidence.sqlite'), experiment);
  let journal: SqliteOmegaDurableTaskJournalStore | undefined;

  function activity<T extends JsonValue>(stage: Stage, schema: z.ZodType<T>,
    work: (prior: Readonly<Record<string, JsonValue>>) => unknown): OmegaDurableTaskStepDefinition {
    return { stepId: stage, stepKind: 'activity', handler: async ({ priorResults }) => {
      const cached = ledger.output(stage);
      if (cached !== undefined) return { result: schema.parse(cached) };
      const result = schema.parse(await work(priorResults));
      ledger.complete(stage, result);
      return { result };
    } };
  }

  try {
    journal = await SqliteOmegaDurableTaskJournalStore.open(join(options.directory, 'omega.sqlite'));
    const receipt = await runOmegaDurableTaskEpoch({
      taskId: experiment.experimentId, epochId: 'phase-1', journal, claimLeaseMs: 240_000,
      steps: [
        activity('inspect', NightShiftDirector, () => {
          if (!intact(snapshot)) throw new Error('Target changed');
          return { role: 'director', experiment };
        }),
        activity('discover', Discovery, () => ledger.claim('discover') ? options.red.discover(snapshot.source) : uncertain),
        activity('observe', observation, async prior => {
          const { output } = Discovery.parse(prior.discover);
          if (!output) return null;
          const test = generate(output);
          return { test, actual: await execute(snapshot.source, test.input) };
        }),
        activity('reproduce', Defect.nullable(), prior => {
          const observed = observation.parse(prior.observe);
          return observed && reproduce(snapshot, observed.test, observed.actual);
        }),
        activity('repair', Repair.nullable(), prior => {
          const defect = Defect.nullable().parse(prior.reproduce);
          if (!defect || !intact(snapshot)) return null;
          const assignment = BlueShiftManager.parse({ file: 'score.js', defect });
          return ledger.claim('repair') ? options.blue.repair(snapshot.source, assignment) : uncertain;
        }),
        activity('verify', VerificationResult, prior => verify(snapshot, prior.observe !== null,
          Defect.nullable().parse(prior.reproduce), Repair.nullable().parse(prior.repair)?.output?.source)),
        activity('decide', IndependentArbiter, async prior => {
          const local = VerificationResult.parse(prior.verify);
          const gate = !local.issue && local.patch ? await options.gate(local.patch.digest) : 'unavailable';
          if (!intact(snapshot)) return decide({ ...local, issue: 'drift', protectedIntact: false }, 'unavailable');
          return decide(local, gate);
        }),
      ],
    });
    if (receipt.status !== 'succeeded') {
      throw new Error(`Omega activity incomplete: ${ledger.checkpoint().pending[0] ?? 'journal'}. Resume with the same ID after the lease expires.`);
    }
    const checkpoint = ledger.checkpoint();
    if (!checkpoint.decision) throw new Error('Missing ledger evidence');
    return { checkpoint, stats: ledger.stats(), omega: receipt.counts,
      red: Discovery.parse(ledger.output('discover')).attempts,
      blue: Repair.nullable().parse(ledger.output('repair'))?.attempts ?? [] };
  } finally {
    journal?.close();
    ledger.close();
  }
}
