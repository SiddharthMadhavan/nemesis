import { createServer, type ServerResponse } from 'node:http';
import { lstat, open, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { parseRun, type Feed } from './schema.js';

const types = new Map([['.html','text/html'], ['.js','text/javascript'], ['.css','text/css'],
  ['.woff2','font/woff2'], ['.woff','font/woff']]);
const filename = /^dashboard-([a-zA-Z0-9][a-zA-Z0-9_-]{0,39})\.json$/;

async function listRuns(directory:string) {
  const entries = await readdir(directory, { withFileTypes:true }).catch((error:NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const runs = await Promise.all(entries.filter(entry => entry.isFile() && filename.test(entry.name)).map(async entry => {
    const path = join(directory, entry.name);
    const stat = await lstat(path);
    return { path, id:filename.exec(entry.name)![1], modified:stat.mtimeMs, valid:stat.isFile() };
  }));
  return runs.filter(r => r.valid).sort((a,b) => b.modified - a.modified);
}

export async function readFeed(directory:string, selected:string | null):Promise<Feed> {
  const runs = await listRuns(directory);
  const ids = runs.map(r => r.id);
  const target = selected === null ? runs[0] : runs.find(r => r.id === selected);
  if (!target) return { ids, run:null };
  const file = await open(target.path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error('Invalid dashboard file');
    const data = await file.readFile('utf8');
    return { ids, run:parseRun(JSON.parse(data), target.id) };
  } finally { await file.close(); }
}

function fail(response:ServerResponse, code:number) {
  response.writeHead(code, { 'Content-Type':'text/plain' }).end('Unavailable');
}

export function dashboardServer(directory:string, assets:string) {
  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    const host = `127.0.0.1:${request.socket.localPort}`;
    if (request.headers.host !== host || (request.headers.origin && request.headers.origin !== `http://${host}`) ||
        request.headers['sec-fetch-site'] === 'cross-site') return fail(response, 403);
    if (request.method !== 'GET') return fail(response, 405);
    try {
      const url = new URL(request.url!, `http://${host}`);
      if (url.pathname === '/api/runs') {
        const feed = await readFeed(directory, url.searchParams.get('id'));
        response.writeHead(200, { 'Content-Type':'application/json' }).end(JSON.stringify(feed));
        return;
      }
      const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const type = types.get(extname(name));
      if (!type || (name !== 'index.html' && !/^assets\/[\w.-]+$/.test(name))) return fail(response, 404);
      const file = await open(join(assets,name), 'r');
      try {
        const body = await file.readFile();
        response.writeHead(200, { 'Content-Type':type }).end(body);
      }
      finally { await file.close(); }
    } catch { fail(response, 503); }
  });
}
