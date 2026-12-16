import { blackBox, validateCase, type Case } from './blackbox.ts';
import { canonical, type Snapshot } from './evaluation.ts';

// Operator-side contract only. No benchmark, filenames from the private store or example answers here.
export type Benchmark = {
  reference: Snapshot;
  cases: Case[];
  changes: { path: string; before: string; after: string }[];
  tests: Snapshot;
  requirements: string;
};

export function materialize(data: Benchmark, selected = data.changes) {
  const files = { ...data.reference };
  for (const change of selected) {
    const { path, before, after } = change;
    if (!Object.hasOwn(files, path) || typeof before !== 'string' || !before || typeof after !== 'string' || before === after ||
        files[path].split(before).length !== 2) throw new Error('Invalid change');
    files[path] = files[path].replace(before, () => after);
  }
  canonical(files);
  return files;
}

export function validateBenchmark(data: Benchmark) {
  canonical(data.reference);
  if (!Object.hasOwn(data.reference, 'src/app.ts') || !Array.isArray(data.cases) || data.cases.length < 15 ||
    data.cases.length > 20 || !Array.isArray(data.changes) || data.changes.length !== data.cases.length ||
    new Set(data.cases.map(item => JSON.stringify(item.steps.map(step => step.request)))).size !== data.cases.length ||
    typeof data.requirements !== 'string' || !data.requirements.trim() || data.requirements.length > 32_768 ||
    !data.tests || Object.getPrototypeOf(data.tests) !== Object.prototype || !Object.keys(data.tests).length ||
    Object.keys(data.tests).length > 32 || !Object.entries(data.tests).every(([key, value]) =>
      /^tests\/[a-zA-Z0-9_-]+\.test\.ts$/.test(key) && typeof value === 'string' && !!value.trim() && value.length <= 65536)) throw Error();
  for (const item of data.cases) validateCase(item);
  const baseline = materialize(data);
  for (const change of data.changes) materialize(data, [change]);
  return baseline;
}

/** One fresh process per scenario. Infrastructure errors never count as detected defects. */
export async function verifyBenchmark(data: Benchmark, image: string, publicSuite: (files: Snapshot) => Promise<void>,
  check = blackBox) {
  const baseline = validateBenchmark(data);
  await publicSuite(data.reference);
  await publicSuite(baseline);
  for (const [i, item] of data.cases.entries()) {
    const single = materialize(data, [data.changes[i]]);
    const restored = materialize(data, data.changes.filter((_, index) => index !== i));
    if (!await check(image, data.reference, item) || await check(image, single, item) ||
        await check(image, baseline, item) || !await check(image, restored, item)) throw new Error('Differential check failed');
  }
  return { baseline, total: data.cases.length };
}
