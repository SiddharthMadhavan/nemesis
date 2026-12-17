import { z } from 'zod';

export const Id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
export const Digest = z.string().regex(/^[a-f0-9]{64}$/);
export const Source = z.string().trim().min(1).max(4096);
export const Strategy = z.literal('score-boundary-v1');
export type Strategy = z.infer<typeof Strategy>;
export const Experiment = z.strictObject({
  shiftId: Id, experimentId: Id, strategy: Strategy, fingerprint: Digest,
});
export type Experiment = z.infer<typeof Experiment>;
export const NightShiftDirector = z.strictObject({ role: z.literal('director'), experiment: Experiment });
export type NightShiftDirector = z.infer<typeof NightShiftDirector>;

export const RedShiftManager = z.strictObject({
  input: z.int().min(-10).max(110).refine(n => n < 0 || n > 100),
});
export type RedShiftManager = z.infer<typeof RedShiftManager>;
export const TestCase = z.strictObject({ input: z.int().min(-1000).max(1000), expected: z.int().min(0).max(100) });
export type TestCase = z.infer<typeof TestCase>;
export const Defect = z.strictObject({
  test: TestCase, observed: z.number(), reproduced: z.number(),
}).refine(d => d.observed === d.reproduced && d.observed !== d.test.expected);
export type Defect = z.infer<typeof Defect>;
export const BlueShiftManager = z.strictObject({ file: z.literal('score.js'), defect: Defect });
export type BlueShiftManager = z.infer<typeof BlueShiftManager>;
export const WorkerAgent = z.strictObject({ source: Source });
export type WorkerAgent = z.infer<typeof WorkerAgent>;
export const CandidatePatch = z.strictObject({
  file: z.literal('score.js'), source: Source, diff: z.string().min(1), digest: Digest,
});
export type CandidatePatch = z.infer<typeof CandidatePatch>;

export const Attempt = z.strictObject({
  exit: z.int().nullable(), durationMs: z.int().nonnegative(),
  modelSteps: z.int().nonnegative().optional(),
  error: z.enum(['spawn', 'timeout', 'overflow', 'invalid-output', 'unreachable', 'cli', 'uncertain', 'auth', 'config', 'schema', 'permission']).nullable(),
});
export type Attempt = z.infer<typeof Attempt>;
const attempts = z.array(Attempt).min(1).max(2);
function validReceipt(receipt: { attempts: Attempt[]; output: unknown }) {
  const last = receipt.attempts.at(-1);
  if (!last) return false;
  return receipt.output === null ? last.error !== null : last.exit === 0 && last.error === null;
}
export const Discovery = z.strictObject({ attempts, output: RedShiftManager.nullable() }).refine(validReceipt);
export const Repair = z.strictObject({ attempts, output: WorkerAgent.nullable() }).refine(validReceipt);
export const VerificationResult = z.strictObject({
  defect: Defect.nullable(), patch: CandidatePatch.nullable(), actual: z.number().nullable(),
  protectedIntact: z.boolean(), regressions: z.array(z.boolean()).max(32),
  issue: z.enum(['discovery', 'not-reproduced', 'repair', 'unchanged', 'drift', 'case', 'regression']).nullable(),
});
export type VerificationResult = z.infer<typeof VerificationResult>;
export const Gate = z.enum(['passed', 'failed', 'pending', 'unavailable']);
export type Gate = z.infer<typeof Gate>;
export const IndependentArbiter = z.strictObject({
  verification: VerificationResult, sonar: Gate, disposition: z.enum(['accepted', 'rejected', 'human-review']),
}).refine(({ verification: v, sonar, disposition }) => disposition !== 'accepted' || (
  sonar === 'passed' && v.issue === null && v.protectedIntact && v.patch !== null && v.defect !== null &&
  v.actual === v.defect.test.expected && v.regressions.length > 0 && v.regressions.every(Boolean)
));
export type IndependentArbiter = z.infer<typeof IndependentArbiter>;

export const stages = ['inspect', 'discover', 'observe', 'reproduce', 'repair', 'verify', 'decide'] as const;
export const Stage = z.enum(stages);
export type Stage = z.infer<typeof Stage>;
export const ShiftEvent = z.strictObject({
  experimentId: Id, at: z.iso.datetime(), stage: Stage, kind: z.enum(['dispatch', 'completed']),
});
export type ShiftEvent = z.infer<typeof ShiftEvent>;
export const Checkpoint = z.strictObject({
  experiment: Experiment, completed: z.array(Stage), pending: z.array(Stage),
  decision: IndependentArbiter.nullable(),
}).refine(c => [...c.completed, ...c.pending].join() === stages.join() &&
  (c.pending.length === 0) === (c.decision !== null));
export type Checkpoint = z.infer<typeof Checkpoint>;
