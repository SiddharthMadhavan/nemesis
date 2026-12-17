import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { supervise } from '../src/supervisor.js';

async function fixture(t: TestContext) {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'nemesis tree ')));
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 5 }));
  const { PATH, SystemRoot, TEMP, TMP, USERPROFILE } = process.env;
  return { cwd, env: { PATH, SystemRoot, TEMP, TMP, USERPROFILE }, file: process.execPath, timeoutMs: 15_000, input: '' };
}

test('passes exact UTF-8 stdin, literal native arguments, scratch cwd and exit status', async t => {
  const options = await fixture(t);
  const input = '"quoted"\nsecret prompt λ 🚀\r\n'.repeat(3_000);
  const args = ['', '--output-schema', JSON.stringify({ type: 'object', description: 'a "b" 😃' }), 'C:\\path with spaces\\', '& $env:PATH | echo'];
  const script = `
    console.log(JSON.stringify([process.argv.slice(1), process.cwd(), require('fs').readFileSync(0, 'utf8')]));
    console.error('diagnostic');
    process.exitCode = 75;
  `;
  const result = await supervise({ ...options, input, args: ['-e', script, '--', ...args] });
  assert.equal(result.error, null);
  assert.equal(result.exit, 75);
  assert.equal(result.stderr.trim(), 'diagnostic');
  assert.deepEqual(JSON.parse(result.stdout), [args, options.cwd, input]);
});

async function alive(pid: number) {
  try {
    process.kill(pid, 0);
    // Linux containers may not reap orphaned zombies promptly.
    if (process.platform === 'linux') return !/\) Z /.test(await readFile(`/proc/${pid}/stat`, 'utf8'));
    return true;
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? '')) return false;
    throw error;
  }
}

// Use actual OS children and inherited pipes: waiting for 'close' before
// tearing down the group/job would hang even after a successful root exit.
for (const scenario of ['success', 'timeout', 'cancelled', 'overflow'] as const) {
  test(`reaps root and grandchild on ${scenario}`, async t => {
    const options = await fixture(t);
    const controller = new AbortController();
    const grandchild = `
      require('fs').writeFileSync('ready', JSON.stringify([process.ppid, process.pid]));
      setTimeout(() => {}, 30000);
    `;
    const root = `
      const helper = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}],
        { stdio: 'inherit', windowsHide: true });
      helper.unref();
      const timer = setInterval(() => {
        if (!require('fs').existsSync('ready')) return;
        if ('${scenario}' === 'success') { clearInterval(timer); console.log('done'); }
        if ('${scenario}' === 'overflow') { clearInterval(timer); process.stderr.write('x'.repeat(262145)); }
      }, 10);
    `;
    const timeout = process.platform === 'win32' ? 10_000 : 2_000;
    const running = supervise({ ...options, args: ['-e', root], input: 'x'.repeat(512 * 1024), signal: controller.signal,
      timeoutMs: scenario === 'timeout' ? timeout : options.timeoutMs });
    const marker = join(options.cwd, 'ready');
    if (scenario === 'cancelled') {
      const until = Date.now() + options.timeoutMs;
      while (Date.now() < until && !(await readFile(marker).catch(() => null))?.length) await delay(20);
      controller.abort();
    }
    const result = await running;
    assert.equal(result.error, scenario === 'success' ? null : scenario);
    assert.equal(result.exit, scenario === 'success' ? 0 : null);
    assert.equal(result.stdout.trim(), scenario === 'success' ? 'done' : '');
    assert.equal(result.stderr, '');
    const pids: number[] = JSON.parse(await readFile(marker, 'utf8'));
    for (const pid of pids) {
      for (let i = 0; i < 100 && await alive(pid); i++) await delay(20);
      assert.equal(await alive(pid), false, `leaked PID ${pid}`);
    }
  });
}

test('pre-cancelled request never dispatches; missing executable fails closed', async t => {
  const fixtureOptions = await fixture(t);
  const options = { ...fixtureOptions, file: join(fixtureOptions.cwd, 'nemesis-no-such-executable'), args: [] };
  assert.equal((await supervise({ ...options, file: 'node' })).error, 'spawn');
  assert.equal((await supervise({ ...options, signal: AbortSignal.abort() })).error, 'cancelled');
  assert.equal((await supervise(options)).error, 'spawn');
});
