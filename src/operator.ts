import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonical, evaluationServer, port, windowMs, type Snapshot } from './evaluation.ts';
import { blackBox, publicSuite } from './blackbox.ts';
import { validateBenchmark, verifyBenchmark, type Benchmark } from './benchmark.ts';

const root = 'C:\\ProgramData\\NemesisOperator';
const vault = join(root, 'private');
const exchange = join(root, 'exchange');
const load = (file: string) => readFileSync(join(vault, file), 'utf8');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

function checkIdentity() {
  if (process.platform !== 'win32' || realpathSync(fileURLToPath(import.meta.url)) !== join(root, 'bin', 'operator.ts')) throw Error();
  const expected = readFileSync(join(root, 'bin', 'operator.sid'), 'ascii').trim();
  const actual = execFileSync('C:\\Windows\\System32\\whoami.exe', ['/user', '/fo', 'csv', '/nh'], {encoding:'utf8'});
  if (!/^S-1-5-21-[0-9-]+$/.test(expected) || !actual.trim().endsWith(`"${expected}"`) || realpathSync(vault) !== vault) throw Error();
  process.chdir(vault);
  const docker = 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe';
  const daemon = execFileSync(docker, ['--config', join(root, 'bin'), 'info', '--format', '{{.ID}}'], {
    env: { SystemRoot: process.env.SystemRoot }, stdio: ['ignore','pipe','ignore'], timeout: 15000, encoding: 'utf8',
  }).trim();
  const runtime = readFileSync(join(root, 'bin', 'runtime.id'), 'ascii').trim();
  if (!daemon || !runtime || daemon === runtime) throw Error();
}

// The author has no tools and cannot write files. Only this trusted operator process stores the private reply.
function author() {
  const file = join(vault, 'benchmark.json');
  if (existsSync(file)) throw Error();
  const prompt = `Create an original strict TypeScript Node 24 e-commerce benchmark. Output a single JSON object, no markdown.
  Shape: {reference: Record<sourcePath,string>, tests: Record<publicTestPath,string>, requirements: string,
  changes: Array<{path:string,before:string,after:string}>, cases: Array<{steps:Array<{request:{method:string,url:string,payload?:object},status:number,fields:Record<dotPath,string|number|boolean|null>}>}>}.
  Start with correct multi-file implementation in src/*.ts, Fastify 5, Zod 4 and node:sqlite transactions, deterministic in-memory seed and identifiers.
  Export buildApp() from src/app.ts returning a fresh Fastify instance, no logging or listener. Use erasable ESM TypeScript, relative .js imports resolving to TypeScript files and no build step.
  Include inventory/reservations, cart/pricing, coupons, order checkout/cancel, simulated payment and partial refunds.
  Document API, seed, schema and business rules in requirements without any defect hints. Include substantial ordinary tests/*.test.ts using Vitest 4 inject and close.
  Then specify exactly 16 independent realistic logical mistakes across those domains, each as one unique literal source substring replacement (no overlap).
  No revealing comments or identifiers. Both variants must strictly compile and pass every public test. Cases are private only: one scenario per change in matching order.
  Every case starts from a fresh seed. Only request method, path and optional JSON payload go to the app. Expected HTTP status 200-499 plus exact primitive JSON fields via dot paths; no empty response except 204. At most 32 steps. Each case passes on reference, fails on only its change, fails on combined baseline, passes when its change alone is restored. No filesystem, environment, subprocess or network access.`;
  const cli = join(process.env.LOCALAPPDATA!, 'Programs', 'tirion', 'tirion.exe');
  const answer = execFileSync(cli, ['--prompt', '-', '--ephemeral', '--quiet', '--format', 'result-json', '--deny-tool', '*',
    '--no-subagents', '--no-memory-auto-save', '--prompt-permission-mode', 'fail-on-ask', '--max-model-requests', '1', '--timeout', '1200'],
  { cwd: vault, input: prompt, encoding: 'utf8', timeout: 1210000, maxBuffer: 4 * 1024 * 1024, stdio: ['pipe','pipe','ignore'] });
  const data = parseAuthorReply(answer);
  writeFileSync(file, JSON.stringify(data), { flag: 'wx' });
}

export function parseAuthorReply(answer: string): Benchmark {
  const result = JSON.parse(answer);
  if (result.outcome?.status !== 'completed' || result.tools?.calls !== 0) throw Error();
  const data: Benchmark = JSON.parse(result.final_text);
  validateBenchmark(data);
  return data;
}

async function main() {
  checkIdentity();
  const [, , mode, image] = process.argv;
  if (mode === 'author') return author();
  if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw Error();
  const raw = load('benchmark.json');
  const data: Benchmark = JSON.parse(raw);
  const baseline = validateBenchmark(data);
  const binding = hash(image + raw);
  if (mode === 'verify') {
    const proof = await verifyBenchmark(data, image, files => publicSuite(image, files, data.tests));
    writeFileSync(join(vault, 'verified'), binding);
    console.log(JSON.stringify({ total: proof.total, detected: proof.total, baseline: hash(canonical(baseline)) }));
    return;
  }
  if (load('verified') !== binding) throw Error();
  if (mode === 'stage') {
    // Remain inside private custody until human review. No automatic transfer to either Git checkout.
    stagePublic(join(vault, 'review'), data);
    return;
  }
  if (mode !== 'serve') throw Error();
  const { stop } = await serveWindow(exchange, port, baseline, data.cases.length, async (files: Snapshot) => {
    let passed = 0;
    for (const item of data.cases) if (await blackBox(image, files, item)) passed++;
    return passed;
  });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.log('Evaluator ready. Start the six-hour shift within 30 minutes.');
}

export async function serveWindow(directory: string, listenPort: number, baseline: Snapshot, total: number,
  score: (files: Snapshot) => Promise<number>) {
  const key = randomBytes(32);
  const capability = join(directory, 'session.key');
  const server = evaluationServer(key, baseline, total, score);
  try {
    server.listen(listenPort, '127.0.0.1');
    await once(server, 'listening');
    writeFileSync(capability, key, { flag: 'wx', mode: 0o600 });
  } catch {
    server.close();
    key.fill(0);
    throw new Error('Cannot start evaluation window');
  }
  let closed = false;
  const stop = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
    key.fill(0);
    rmSync(capability, { force: true });
  };
  const timer = setTimeout(stop, windowMs);
  return { server, stop };
}

export function stagePublic(staging: string, data: Benchmark) {
  const baseline = validateBenchmark(data);
  mkdirSync(staging);
  for (const [name, text] of Object.entries({ ...baseline, ...data.tests, 'API.md': data.requirements })) {
    const file = join(staging, name);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text, { flag: 'wx' });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch(() => { console.error('Operator action failed; no public evidence issued'); process.exitCode = 1; });
}
