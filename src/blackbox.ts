import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonical, type Snapshot } from './evaluation.ts';

export type Case = { steps: { request: { method: string; url: string; payload?: unknown }; status: number;
  fields: Record<string, string | number | boolean | null> }[] };

// This constant is the only guest program. No oracle, expected value or private file crosses stdin.
const driver = `
const fs = require('node:fs');
const {files, requests} = JSON.parse(fs.readFileSync(0, 'utf8'));
for (const [path, value] of Object.entries(files)) {
  fs.mkdirSync(require('node:path').dirname(path), {recursive:true});
  fs.writeFileSync(path, value, {flag:'wx'});
}
fs.writeFileSync('package.json', JSON.stringify({type:'module'}));
(async () => {
  const {buildApp} = await import('./src/app.ts');
  const app = await buildApp();
  const results = [];
  for (const request of requests) {
    const res = await app.inject(request);
    results.push({status: res.statusCode, body: res.body ? JSON.parse(res.body) : null});
  }
  await app.close();
  process.stdout.write(JSON.stringify(results));
})().catch(() => process.exit(1));`;

export function validateCase(item: Case) {
  if (!Array.isArray(item.steps) || !item.steps.length || item.steps.length > 32 || JSON.stringify(item).length > 32768) throw Error();
  for (const { request, status, fields } of item.steps) {
    if (!['GET','POST','PUT','PATCH','DELETE'].includes(request.method) || !/^\/[\w./?&=%-]*$/.test(request.url) ||
        Object.keys(request).some(k => !['method','url','payload'].includes(k)) ||
        !Number.isInteger(status) || status < 200 || status > 499 || Object.getPrototypeOf(fields) !== Object.prototype ||
        Object.entries(fields).some(([k, v]) => !/^[\w-]+(?:\.[\w-]+)*$/.test(k) ||
          (v !== null && !['number','string','boolean'].includes(typeof v)))) throw Error();
  }
}

export function compare(item: Case, results: unknown) {
  if (!Array.isArray(results) || results.length !== item.steps.length || results.some(r => !Number.isInteger(r?.status) ||
    r.status < 100 || r.status > 599 || !Object.hasOwn(r, 'body'))) throw Error();
  return item.steps.every(({ status, fields }, i) => results[i].status === status &&
    Object.entries(fields).every(([key, expected]) => {
      let current = results[i].body;
      for (const segment of key.split('.')) {
        if (!current || typeof current !== 'object' || !Object.hasOwn(current, segment)) return false;
        current = current[segment];
      }
      return current === expected;
    }));
}

export async function blackBox(image: string, files: Snapshot, item: Case): Promise<boolean> {
  if (!/^sha256:[0-9a-f]{64}$/.test(image)) throw Error();
  canonical(files);
  validateCase(item);
  const binary = process.platform === 'win32' ? 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe' : '/usr/bin/docker';
  const cwd = await mkdtemp(join(tmpdir(), 'operator-'));
  const name = `evaluation-${randomUUID()}`;
  const invoke = (args: string[], input = '') => new Promise<string>((resolve, reject) => {
    const child = execFile(binary, ['--config', cwd, ...args], { cwd, env: { SystemRoot: process.env.SystemRoot },
      timeout: 15_000, maxBuffer: 256 * 1024, killSignal: 'SIGKILL', windowsHide: true, encoding: 'utf8' },
    (error, out) => error ? reject(new Error('Guest unavailable')) : resolve(out));
    child.stdin?.on('error', () => { /* checked on exit */ });
    child.stdin?.end(input);
  });
  try {
    const output = await invoke(['run', '--name', name, '-i', '--pull=never', '--read-only', '--network=none',
      '--user=10001:10001', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=64', '--cpus=1',
      '--memory=512m', '--memory-swap=512m', '--no-healthcheck', '--log-driver=none', '--workdir=/work',
      '--tmpfs=/work:rw,noexec,nosuid,nodev,size=8m,uid=10001,gid=10001,mode=0700',
      '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=32m,mode=1777', '--entrypoint=/usr/local/bin/node', image, '-e', driver],
    JSON.stringify({ files, requests: item.steps.map(step => step.request) }));
    return compare(item, JSON.parse(output));
  } finally {
    try { await invoke(['rm', '--force', name]); } finally { await rm(cwd, { recursive: true, force: true }); }
  }
}
