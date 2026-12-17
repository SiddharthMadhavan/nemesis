// Portable protocol. Uses only Node built-ins so the operator can install a reviewed copy, not run from Git.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, request } from 'node:http';
import { performance } from 'node:perf_hooks';

export type Snapshot = Record<string, string>;
const maximum = 1024 * 1024;
const path = '/v1/evaluate';
export const port = 47831;
export const shiftMs = 6 * 60 * 60 * 1000;
export const setupMs = 30 * 60 * 1000;
export const dockerCallMs = 15_000;
// Each of up to 20 scenarios inspects its image, runs a guest and removes it.
export const evaluationTimeoutMs = 20 * 3 * dockerCallMs + 60_000;
export const evaluationLeaseMs = evaluationTimeoutMs + 60_000;
export const windowMs = setupMs + shiftMs + evaluationLeaseMs;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const sign = (key: Buffer, data: string) => createHmac('sha256', key).update(data).digest('hex');
function matches(expected: string, input: unknown) {
  return typeof input === 'string' && /^[0-9a-f]{64}$/.test(input) && timingSafeEqual(Buffer.from(expected), Buffer.from(input));
}
function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid evaluation envelope');
}
export function canonical(files: Snapshot) {
  requireValid(files && Object.getPrototypeOf(files) === Object.prototype);
  // Signed snapshots use ordinal ordering independent of the controller's locale.
  const names = Object.keys(files).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  requireValid(names.length && names.length <= 80 && new Set(names.map(n => n.toLowerCase())).size === names.length);
  let bytes = 0;
  for (const name of names) {
    const text = files[name];
    requireValid(name.length <= 160 && /^src\/(?:[a-zA-Z0-9][\w.-]*\/)*[a-zA-Z0-9][\w.-]*\.ts$/.test(name) &&
      !name.includes('..') && !/\.(?:d|spec|test)\.ts$/i.test(name) && typeof text === 'string' && !!text.trim() &&
      !/[\0\uD800-\uDFFF]/u.test(text) && Buffer.byteLength(text) <= 65536);
    bytes += Buffer.byteLength(text);
  }
  requireValid(bytes <= 512 * 1024);
  return JSON.stringify(Object.fromEntries(names.map(name => [name, files[name]])));
}
export type Score = { digest: string; total: number; passed: number };
function sanitize(digest: string, total: number, passed: number): Score {
  requireValid(Number.isInteger(total) && total >= 15 && total <= 20 && Number.isInteger(passed) && passed >= 0 && passed <= total);
  return { digest, total, passed };
}

/** One private operator, one bounded run. Neither endpoints, paths, tests nor commands are client inputs. */
export function evaluationServer(key: Buffer, baseline: Snapshot, total: number, score: (files: Snapshot) => Promise<number>,
  clock = () => performance.now()) {
  requireValid(key.length === 32);
  sanitize('', total, 0);
  const approved = Object.keys(JSON.parse(canonical(baseline)));
  const deadline = clock() + windowMs;
  const nonces = new Set<string>();
  const receipts = new Map<string, Score>();
  let busy = false;
  let remaining = 64;
  const server = createServer({ maxHeaderSize: 2048, requestTimeout: 10_000, headersTimeout: 5000 }, async (req, res) => {
    const reject = () => { res.writeHead(403, { Connection: 'close' }); res.end(); };
    try {
      const length = Number(req.headers['content-length']);
      const nonce = req.headers['x-nonce'];
      requireValid(req.socket.remoteAddress === '127.0.0.1');
      if (req.method === 'GET' && req.url === '/v1/ready') {
        requireValid(typeof nonce === 'string' && /^[0-9a-f]{32}$/.test(nonce) &&
          matches(sign(key, `ready:${nonce}`), req.headers['x-signature']));
        const available = Math.floor(deadline - evaluationLeaseMs - clock());
        requireValid(available > 0 && remaining > 0 && nonces.size < 512);
        const output = String(available);
        res.writeHead(200, { 'Cache-Control': 'no-store', Connection: 'close',
          'X-Signature': sign(key, `remaining:${nonce}:${output}`) });
        res.end(output);
        return;
      }
      requireValid(req.method === 'POST' && req.url === path &&
        Number.isInteger(length) && length > 0 && length <= maximum && typeof nonce === 'string' && /^[a-f0-9]{32}$/.test(nonce));
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString('utf8');
      requireValid(matches(sign(key, `request:${nonce}:${body}`), req.headers['x-signature']) && clock() < deadline - evaluationLeaseMs &&
        nonces.size < 512 && !nonces.has(nonce) && !busy);
      nonces.add(nonce);
      const files: Snapshot = JSON.parse(body);
      requireValid(canonical(files) === body && JSON.stringify(Object.keys(files)) === JSON.stringify(approved));
      const digest = sha(body);
      let result = receipts.get(digest);
      if (!result) {
        requireValid(remaining-- > 0);
        busy = true;
        try { result = sanitize(digest, total, await score(files)); } finally { busy = false; }
        receipts.set(digest, result);
      }
      requireValid(clock() < deadline);
      const output = JSON.stringify(result);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close',
        'X-Signature': sign(key, `response:${nonce}:${output}`) });
      res.end(output);
    } catch { reject(); }
  });
  server.maxConnections = 8;
  server.on('clientError', (_error, socket) => socket.destroy());
  return server;
}

/** Authenticated preflight does not evaluate a snapshot or spend a submission. */
export async function remainingTime(key: Buffer, localPort = port) {
  requireValid(key.length === 32);
  const nonce = randomBytes(16).toString('hex');
  const response = await fetch(`http://127.0.0.1:${localPort}/v1/ready`, { redirect: 'error',
    signal: AbortSignal.timeout(5000), headers: { 'X-Nonce': nonce, 'X-Signature': sign(key, `ready:${nonce}`) } });
  requireValid(response.status === 200);
  const body = await response.text();
  requireValid(/^\d{1,8}$/.test(body) && matches(sign(key, `remaining:${nonce}:${body}`), response.headers.get('x-signature')));
  return Number(body);
}

/** Controller only. Never forward this capability, response or diagnostic output to model workers. */
export async function evaluate(key: Buffer, files: Snapshot, localPort = port): Promise<Score> {
  const body = canonical(files);
  requireValid(key.length === 32 && Buffer.byteLength(body) <= maximum);
  const nonce = randomBytes(16).toString('hex');
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Evaluation unavailable'));
    const req = request({ hostname: '127.0.0.1', port: localPort, method: 'POST', path, agent: false,
      signal: AbortSignal.timeout(evaluationTimeoutMs), headers: { 'Content-Length': Buffer.byteLength(body),
        'X-Nonce': nonce, 'X-Signature': sign(key, `request:${nonce}:${body}`) } }, async res => {
      try {
        requireValid(res.statusCode === 200);
        let output = '';
        for await (const chunk of res) {
          output += chunk;
          requireValid(output.length <= 256);
        }
        requireValid(matches(sign(key, `response:${nonce}:${output}`), res.headers['x-signature']));
        const { total, passed } = JSON.parse(output);
        const score = sanitize(sha(body), total, passed);
        requireValid(JSON.stringify(score) === output);
        resolve(score);
      } catch { res.destroy(); fail(); }
    });
    req.on('error', fail);
    req.end(body);
  });
}
