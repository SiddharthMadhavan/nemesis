import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonical, dockerCallMs, type Snapshot } from './evaluation.ts';

export type Case = { steps: { request: { method: string; url: string; payload?: unknown }; status: number;
  fields: Record<string, string | number | boolean | null> }[] };

// This constant is the only guest program. No oracle, expected value or private file crosses stdin.
const driver = `
const fs = require('node:fs');
const {files, requests} = JSON.parse(fs.readFileSync(0, 'utf8'));
const ts = require('typescript');
for (const [path, value] of Object.entries(files)) {
  fs.mkdirSync(require('node:path').dirname(path), {recursive:true});
  const source = ts.transpileModule(value, {fileName:path,compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
  fs.writeFileSync(path.slice(0,-3)+'.js', source.outputText, {flag:'wx'});
}
fs.writeFileSync('package.json', JSON.stringify({type:'module'}));
(async () => {
  const {buildApp} = await import('./src/app.js');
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
  if (!item || !Array.isArray(item.steps) || !item.steps.length || item.steps.length > 32 || JSON.stringify(item).length > 32768) throw Error();
  for (const { request, status, fields } of item.steps) {
    if (!request || typeof request.url !== 'string' || !['GET','POST','PUT','PATCH','DELETE'].includes(request.method) ||
        !/^\/(?!\/)[\w./?&=%-]*$/.test(request.url) ||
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
  return compare(item, await responses(image, files, item));
}

async function responses(image: string, files: Snapshot, item: Case): Promise<unknown> {
  canonical(files);
  validateCase(item);
  const output = await isolated(image, driver, JSON.stringify({ files, requests: item.steps.map(step => step.request) }));
  return JSON.parse(output);
}

/** Only for the public checkout simulation, whose requests each include all initial state. */
export async function statelessChecks(image: string, files: Snapshot, item: Case) {
  const values = await responses(image, files, item);
  if (!Array.isArray(values) || values.length !== item.steps.length) throw Error('Invalid public result');
  return item.steps.map((step, i) => compare({ steps: [step] }, [values[i]]));
}

export async function publicSuite(image: string, files: Snapshot, tests: Snapshot) {
  canonical(files);
  if (!Object.keys(tests).length || !Object.keys(tests).every(k => /^tests\/[\w-]+\.test\.ts$/.test(k))) throw Error();
  const program = `
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const inputs = JSON.parse(fs.readFileSync(0, 'utf8'));
for (const [name, text] of Object.entries(inputs)) {
  fs.mkdirSync(require('node:path').dirname(name), {recursive: true});
  fs.writeFileSync(name, text, {flag:'wx'});
}
fs.writeFileSync('package.json', JSON.stringify({type:'module'}));
fs.writeFileSync('tsconfig.json', JSON.stringify({compilerOptions:{target:'ES2022',module:'NodeNext',strict:true,noEmit:true,skipLibCheck:true,types:['node']}}));
execFileSync(process.execPath, ['/node_modules/typescript/bin/tsc','--noEmit'], {stdio:'ignore'});
const report = JSON.parse(execFileSync(process.execPath, ['/node_modules/vitest/vitest.mjs','run','--no-cache','--no-file-parallelism','--reporter=json'], {encoding:'utf8',maxBuffer:2097152}));
if (!report.success || !report.numPassedTests || report.numPassedTests !== report.numTotalTests || report.testResults.length !== Object.keys(inputs).filter(n => n.startsWith('tests/')).length) process.exit(1);
process.stdout.write('ok');`;
  if (await isolated(image, program, JSON.stringify({ ...files, ...tests }), 60_000) !== 'ok') throw Error();
}

async function isolated(image: string, program: string, payload: string, timeout = dockerCallMs) {
  if (!/^sha256:[0-9a-f]{64}$/.test(image)) throw Error();
  const binary = process.platform === 'win32' ? 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe' : '/usr/bin/docker';
  const cwd = await mkdtemp(join(tmpdir(), 'operator-'));
  const name = `evaluation-${randomUUID()}`;
  const invoke = (args: string[], input = '') => new Promise<string>((resolve, reject) => {
    const child = execFile(binary, ['--config', cwd, ...args], { cwd, env: { SystemRoot: process.env.SystemRoot },
      timeout, maxBuffer: 256 * 1024, killSignal: 'SIGKILL', windowsHide: true, encoding: 'utf8' },
    (error, out) => error ? reject(new Error(`Guest ${args[0]} unavailable (${error.killed ? 'timeout' : error.code})`)) : resolve(out));
    child.stdin?.on('error', () => { /* checked on exit */ });
    child.stdin?.end(input);
  });
  let started = false;
  try {
    const config = JSON.parse(await invoke(['image', 'inspect', '--format', '{{json .Config}}', image]));
    if (config.Volumes || !Array.isArray(config.Env) || config.Env.some((v: string) => !/^(?:PATH|NODE_VERSION|YARN_VERSION|HOME)=/.test(v))) {
      throw new Error('Unapproved image configuration');
    }
    started = true;
    const output = await invoke(['run', '--name', name, '-i', '--pull=never', '--read-only', '--network=none',
      '--user=10001:10001', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=64', '--cpus=1',
      '--memory=512m', '--memory-swap=512m', '--no-healthcheck', '--log-driver=none', '--workdir=/work',
      '--tmpfs=/work:rw,noexec,nosuid,nodev,size=8m,uid=10001,gid=10001,mode=0700',
      '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=32m,mode=1777', '--entrypoint=/usr/local/bin/node', image, '-e', program], payload);
    return output;
  } finally {
    try { if (started) await invoke(['rm', '--force', name]); } finally { await rm(cwd, { recursive: true, force: true }); }
  }
}
