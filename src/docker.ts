import childProcess from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { inspectProject, patchedSources, probePath, publicText, type Patch, type Project } from './project.js';
import { digest } from './target.js';

export type CheckResult = {
  build: boolean; regressions: boolean; probe: 'passed' | 'assertion' | 'error'; fingerprint: string | null;
};
const commands = z.strictObject({
  typecheck: z.enum(['tsc', 'tsc-exact']).default('tsc'),
  vitest: z.enum(['vitest', 'vitest-bail']).default('vitest'),
});
export type Commands = z.input<typeof commands>;
const imageRef = /^(?:[a-z0-9][a-z0-9._/:-]*@)?sha256:[0-9a-f]{64}$/;
const node = '/usr/local/bin/node';
const stage = `
  const fs = require('node:fs');
  for (const [path, text] of Object.entries(JSON.parse(fs.readFileSync(0, 'utf8')))) {
    fs.mkdirSync(require('node:path').dirname(path), { recursive: true, mode: 0o755 });
    fs.writeFileSync(path, text, { flag: 'wx', mode: 0o444 });
  }`;

// This file and all verification inputs are owned by UID 10002. Only UID 10001 executes target code.
// Consume a fresh receipt token in the Vitest coordinator before forking any test workers.
function config(paths: string[]) {
  return `import { readFileSync } from 'node:fs';
    const id = readFileSync(0, 'utf8');
    export default { cacheDir: '/tmp/vite', test: {
      include: ${JSON.stringify(paths)}, cache: false, silent: true, allowOnly: false, pool: 'forks',
      fileParallelism: false, testTimeout: 5000, hookTimeout: 5000,
      reporters: [{ onTestRunEnd(modules, unhandled, reason) {
        const files = modules.map(m => ({ path: m.moduleId, state: m.state(),
          errors: [m, ...m.children.allSuites()].flatMap(s => s.errors()).length,
          cases: [...m.children.allTests()].map(t => ({ name: t.fullName, state: t.result().state,
            inverted: !!t.options.fails, errors: (t.result().errors || []).map(e => ({
              name: e.name, message: e.message, actual: e.actual, expected: e.expected,
              atProbe: (e.stack || '').includes('/work/${probePath}:')
            })) })) }));
        process.stdout.write(JSON.stringify({ id, reason, unhandled: unhandled.length, files }));
      }}]
    }};`;
}

const report = z.object({
  id: z.string(), reason: z.enum(['passed', 'failed']), unhandled: z.literal(0),
  files: z.array(z.object({ path: z.string(), state: z.enum(['passed', 'failed']), errors: z.literal(0),
    cases: z.array(z.object({ name: z.string().min(1), inverted: z.literal(false),
      state: z.enum(['passed', 'failed']), errors: z.array(z.object({
        name: z.literal('AssertionError'), message: z.string().min(1), atProbe: z.literal(true),
        actual: z.union([z.string(), z.number(), z.boolean(), z.null()]),
        expected: z.union([z.string(), z.number(), z.boolean(), z.null()]),
      })) })).min(1),
  })),
});
type Output = { exit: number; stdout: string };

function classify(output: Output, paths: string[], id: string): Pick<CheckResult, 'probe' | 'fingerprint'> {
  const result = report.parse(JSON.parse(output.stdout));
  const files = result.files;
  const probe = paths.length === 1 && paths[0] === probePath;
  if (result.id !== id || paths.length !== files.length || !paths.every(path => files.some(f => f.path === `/work/${path}`)) ||
      (probe && files[0].cases.length !== 1)) throw new Error('Incomplete verification');
  if (output.exit === 0 && result.reason === 'passed' && files.every(f => f.state === 'passed' &&
      f.cases.every(c => c.state === 'passed' && !c.errors.length))) return { probe: 'passed', fingerprint: null };
  const test = files[0].cases[0];
  if (probe && output.exit === 1 && result.reason === 'failed' && files[0].state === 'failed' &&
      test.state === 'failed' && test.errors.length === 1 && test.errors[0].expected !== test.errors[0].actual) {
    return { probe: 'assertion', fingerprint: digest(JSON.stringify([test.name, test.errors[0]])) };
  }
  throw new Error('Invalid or failed verification');
}

function client(configDir: string) {
  const binary = process.env.NEMESIS_DOCKER_BIN ?? (process.platform === 'win32'
    ? join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Docker', 'Docker', 'resources', 'bin', 'docker.exe')
    : '/usr/bin/docker');
  if (!isAbsolute(binary)) throw new Error('Expected absolute Docker path');
  return (args: string[], input = '', timeout = 10_000) => new Promise<Output>((resolve, reject) => {
    const child = childProcess.execFile(binary, ['--config', configDir, ...args], {
      env: { SystemRoot: process.env.SystemRoot }, cwd: configDir, shell: false, windowsHide: true,
      timeout, killSignal: 'SIGKILL', maxBuffer: 256 * 1024, encoding: 'utf8',
    }, (error, stdout) => {
      if (error && (error.killed || error.code !== 1)) reject(new Error('Docker failed'));
      else resolve({ exit: error ? 1 : 0, stdout });
    });
    child.stdin?.on('error', () => { /* early exit is checked via the receipt */ });
    child.stdin?.end(input);
  });
}

async function execute(docker: ReturnType<typeof client>, image: string, files: Record<string, string>,
  args: string[], input = '') {
  const name = `nemesis-${randomUUID()}`;
  const run = ['run', '--rm', '--detach', '--name', name, '--pull=never', '--network=none', '--read-only',
    '--user=10001:10001', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=96',
    '--memory=768m', '--memory-swap=768m', '--cpus=1', '--no-healthcheck', '--log-driver=none',
    '--tmpfs=/work:rw,noexec,nosuid,nodev,size=8m,mode=0755,uid=10002,gid=10002',
    '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777', '--workdir=/work',
    '--entrypoint', node, image, '-e', 'setTimeout(() => process.exit(1), 60000)'];
  try {
    if ((await docker(run)).exit !== 0 ||
        (await docker(['exec', '-i', '--user=10002:10002', name, node, '-e', stage], JSON.stringify(files))).exit !== 0) {
      throw new Error('Cannot stage project');
    }
    return await docker(['exec', '-i', '--user=10001:10001', name, node, ...args], input, 30_000);
  } finally {
    if ((await docker(['rm', '--force', name])).exit !== 0) throw new Error('Cannot remove guest');
  }
}

/** Each step has a fresh guest. Neither Docker diagnostics nor target output enter durable evidence. */
export async function checkProject(project: Project, patch: Patch | null, probe: string, image: string,
  options: Commands = {}): Promise<CheckResult> {
  const result: CheckResult = { build: false, regressions: false, probe: 'error', fingerprint: null };
  try {
    const mode = commands.parse(options);
    if (!imageRef.test(image)) return result;
    const current = inspectProject(project.root);
    if (current.fingerprint !== project.fingerprint || current.revision !== project.revision) return result;
    const base = { ...patchedSources(current, patch), 'package.json': JSON.stringify({ type: current.moduleType }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022', module: 'NodeNext',
        skipLibCheck: true, noEmit: true, exactOptionalPropertyTypes: mode.typecheck === 'tsc-exact' } }) };
    const regressionFiles = { ...base, ...current.tests };
    const probeFiles = { ...base, [probePath]: publicText(probe) };
    const dir = await mkdtemp(join(tmpdir(), 'nemesis-docker-'));
    try {
      const docker = client(dir);
      const build = await execute(docker, image, { ...probeFiles, ...current.tests },
        ['/node_modules/typescript/bin/tsc', '-p', 'tsconfig.json', '--noEmit']);
      if (build.exit !== 0 || build.stdout.trim()) return result;
      result.build = true;
      const test = async (files: Record<string, string>, paths: string[]) => {
        const id = randomUUID();
        const output = await execute(docker, image, { ...files, 'vitest.config.mjs': config(paths) },
          ['/node_modules/vitest/vitest.mjs', 'run', '--config', 'vitest.config.mjs', '--configLoader', 'runner',
            ...(mode.vitest === 'vitest-bail' ? ['--bail=1'] : [])], id);
        return classify(output, paths, id);
      };
      await test(regressionFiles, Object.keys(current.tests));
      result.regressions = true;
      const observation = await test(probeFiles, [probePath]);
      return { ...result, ...observation };
    } finally { await rm(dir, { recursive: true, force: true }); }
  } catch { return result; }
}
