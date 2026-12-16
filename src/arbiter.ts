import { getQuickJS } from 'quickjs-emscripten';
import { Defect, IndependentArbiter, TestCase, VerificationResult, type Gate, type RedShiftManager } from './contracts.js';
import { candidate, intact, oracle, type Snapshot } from './target.js';

/** Never evaluate target code in Node. Only a numeric primitive can cross back out. */
export async function execute(source: string, input: number): Promise<number | null> {
  const engine = await getQuickJS();
  using vm = engine.newContext();
  vm.runtime.setMemoryLimit(4 * 1024 * 1024);
  vm.runtime.setMaxStackSize(128 * 1024);
  const deadline = performance.now() + 100;
  vm.runtime.setInterruptHandler(() => performance.now() > deadline);
  using fn = vm.evalCode(`"use strict"; (\n${source}\n)`, 'score.js', { type: 'global' });
  if (fn.error || vm.typeof(fn.value) !== 'function') return null;
  using argument = vm.newNumber(input);
  using result = vm.callFunction(fn.value, vm.undefined, argument);
  if (result.error || vm.typeof(result.value) !== 'number') return null;
  const value = vm.getNumber(result.value);
  return Number.isFinite(value) ? value : null;
}

export function generate(proposal: RedShiftManager): TestCase {
  return TestCase.parse({ input: proposal.input, expected: oracle(proposal.input) });
}

export async function reproduce(snapshot: Snapshot, test: TestCase, observed: number | null) {
  if (observed === null || observed === test.expected || oracle(test.input) !== test.expected) return null;
  for (const c of snapshot.regressions) {
    if (await execute(snapshot.source, c.input) !== c.expected) return null;
  }
  const reproduced = await execute(snapshot.source, test.input);
  return Defect.safeParse({ test, observed, reproduced }).data ?? null;
}

export async function verify(snapshot: Snapshot, discovered: boolean, defect: Defect | null,
  replacement: string | undefined): Promise<VerificationResult> {
  const patch = defect && replacement ? candidate(snapshot.source, replacement) : null;
  const evidence: VerificationResult = {
    defect, patch, actual: null, regressions: [], protectedIntact: intact(snapshot), issue: null,
  };
  if (!evidence.protectedIntact) evidence.issue = 'drift';
  else if (!discovered) evidence.issue = 'discovery';
  else if (!defect) evidence.issue = 'not-reproduced';
  else if (!replacement) evidence.issue = 'repair';
  else if (!patch) evidence.issue = 'unchanged';
  else {
    evidence.actual = await execute(patch.source, defect.test.input);
    for (const c of snapshot.regressions) {
      evidence.regressions.push(await execute(patch.source, c.input) === c.expected);
    }
    if (evidence.actual !== defect.test.expected) evidence.issue = 'case';
    else if (!evidence.regressions.every(Boolean)) evidence.issue = 'regression';
  }
  return VerificationResult.parse(evidence);
}

export function decide(verification: VerificationResult, sonar: Gate): IndependentArbiter {
  const { issue } = verification;
  let disposition = 'human-review';
  if (issue === 'unchanged' || issue === 'not-reproduced' || issue === 'case' || issue === 'regression' || sonar === 'failed') {
    disposition = 'rejected';
  } else if (!issue && sonar === 'passed') disposition = 'accepted';
  return IndependentArbiter.parse({ verification, sonar, disposition });
}
