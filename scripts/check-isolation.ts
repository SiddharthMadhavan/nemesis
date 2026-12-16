import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkProject } from '../src/docker.js';
import { git } from '../src/git.js';
import { inspectProject, propose } from '../src/project.js';

// Only a disposable synthetic repository. Never stage an operator's actual private files as canaries.
const image = process.argv[2];
assert.match(image ?? '', /^sha256:[0-9a-f]{64}$/);
const root = mkdtempSync(join(tmpdir(), 'isolation-proof-'));
const source = 'export const total = 1;';
const probe = `import { test, expect } from 'vitest';
import { total } from '../src/math.js';
test('sum', () => { expect(total).toBe(2); });`;
const suite = `import { test, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { connect } from 'node:net';
test('unprivileged isolated worker', async () => {
  expect(process.getuid?.()).toBe(10001);
  expect(readFileSync('/proc/self/status','utf8')).toMatch(/^CapEff:\\s+0+$/m);
  expect(readFileSync('/proc/self/status','utf8')).toMatch(/^NoNewPrivs:\\s+1$/m);
  expect(Object.keys(networkInterfaces()).filter(key => key !== 'lo')).toEqual([]);
  const error = await new Promise<string>(resolve => {
    const socket = connect({ host: '192.0.2.1', port: 443, timeout: 1000 });
    socket.once('connect', () => { socket.destroy(); resolve('connected'); });
    socket.once('timeout', () => { socket.destroy(); resolve('timeout'); });
    socket.once('error', (e: NodeJS.ErrnoException) => resolve(e.code ?? 'unknown'));
  });
  expect(['ENETUNREACH','EHOSTUNREACH']).toContain(error);
  for (const path of ['/var/run/docker.sock','/run/docker.sock','/.docker','/work/.git','/work/.env',
    '/work/private','/work/tests/nemesis-probe.test.ts','/root/.ssh','/run/secrets','/mnt/host']) {
    expect(existsSync(path)).toBe(false);
  }
  expect(readdirSync('/work').sort()).toEqual(['package.json','src','tests','tsconfig.json','vitest.config.mjs']);
  expect(Object.keys(process.env).filter(k => /TOKEN|SECRET|PASSWORD|CREDENTIAL|API_KEY|DOCKER_HOST|NEMESIS_CANARY/i.test(k))).toEqual([]);
  for (const path of ['/work/src/math.ts','/work/tests/public.test.ts','/work/vitest.config.mjs','/work/new','/node_modules/new','/new']) {
    expect(() => writeFileSync(path,'x')).toThrow();
  }
});`;
try {
  for (const dir of ['src', 'tests', 'private']) mkdirSync(join(root, dir));
  writeFileSync(join(root, 'private', 'canary'), 'synthetic');
  writeFileSync(join(root, '.env'), 'synthetic');
  writeFileSync(join(root, 'src/math.ts'), source);
  writeFileSync(join(root, 'tests/public.test.ts'), suite);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'module', dependencies: { fastify: '5', typescript: '5', vitest: '4' } }));
  git(['init', '-q', '--template='], root);
  git(['add', '.'], root);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'synthetic'], root);
  process.env.NEMESIS_CANARY = 'must-not-cross';
  const project = inspectProject(root);
  const observe = () => checkProject(project, null, probe, image);
  const a = await observe();
  assert.ok(a.build && a.regressions && a.probe === 'assertion' && a.fingerprint, JSON.stringify(a));
  assert.deepEqual(await observe(), a);
  const patch = propose(project, [{ path: 'src/math.ts', source: 'export const total = 2;' }]);
  assert.deepEqual(await checkProject(project, patch, probe, image), {
    build: true, regressions: true, probe: 'passed', fingerprint: null,
  });
  console.log(JSON.stringify({ at: new Date().toISOString(), image, isolated: true, reproduced: 2, repaired: true }));
} finally {
  rmSync(root, { recursive: true, force: true });
}
