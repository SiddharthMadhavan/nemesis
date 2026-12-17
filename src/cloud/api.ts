import { setTimeout as sleep } from 'node:timers/promises';

const maxBytes = 4 * 1024 * 1024;

/** Never follow response-provided links. Bound the decoded body, not just Content-Length. */
async function json(response: Response): Promise<unknown> {
  if (!response.body) throw new Error('Missing response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Response too large');
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

export function client(input: {
  repo: string; githubToken: string; sonarToken?: string; timeoutMs: number;
  claim: (operation: string) => boolean;
}, identity: string) {
  const end = performance.now() + input.timeoutMs;
  const remaining = () => Math.ceil(end - performance.now());
  let budget = 100;

  async function request(service: 'github' | 'sonar', path: string, query: Record<string, string>,
    mutation?: { op: string; data: object }, allowMissing = false) {
    const github = service === 'github';
    const url = new URL(github ? 'https://api.github.com' : 'https://sonarcloud.io');
    url.pathname = github ? `/repos/${input.repo}/${path}` : `/api/${path}`;
    url.search = new URLSearchParams(query).toString();
    const token = github ? input.githubToken : input.sonarToken;
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (github) {
      headers.set('Accept', 'application/vnd.github+json');
      headers.set('X-GitHub-Api-Version', '2022-11-28');
    }
    const body = mutation ? JSON.stringify(mutation.data) : undefined;
    if (mutation) headers.set('Content-Type', 'application/json');
    if (--budget < 0 || remaining() <= 0) throw new Error('Budget exhausted');
    if (mutation && input.claim(`analysis:${identity}:${mutation.op}`) !== true) {
      throw new Error('Unresolved previous dispatch');
    }
    const ms = Math.min(10_000, remaining());
    if (ms <= 0) throw new Error('Timeout');
    const response = await fetch(url, {
      method: mutation ? 'POST' : 'GET', headers, body, redirect: 'error', signal: AbortSignal.timeout(ms),
    });
    if (response.status !== (mutation ? 201 : 200)) {
      await response.body?.cancel();
      if (allowMissing && response.status === 404) return undefined;
      throw new Error('Unexpected response');
    }
    const value = await json(response);
    if (remaining() <= 0) throw new Error('Timeout');
    return value;
  }

  return {
    github: (path: string, query: Record<string, string> = {}) => request('github', path, query),
    lookupRef: (branch: string) => request('github', `git/ref/heads/${branch}`, {}, undefined, true),
    create: (op: 'tree' | 'commit' | 'ref' | 'pr', path: string, data: object) =>
      request('github', path, {}, { op, data }),
    sonar: (path: string, query: Record<string, string>) => request('sonar', path, query),
    async wait() {
      if (remaining() <= 5_000 || budget < 10) return false;
      await sleep(5_000);
      return remaining() > 0;
    },
  };
}

export type Api = ReturnType<typeof client>;
