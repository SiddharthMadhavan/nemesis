import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Digest, type Gate } from './contracts.js';
import { client, type Api } from './cloud/api.js';
import { draft, sha } from './cloud/github.js';

export interface AnalysisEvidence {
  gate: Gate;
  revision?: string;
  pullRequest?: number;
  runId?: number;
  analysisId?: string;
  analysisDate?: string;
}

const path = z.string().max(240).regex(/^src\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.ts$/)
  .refine(name => !name.includes('..') && !/\.(?:d|test|spec)\.ts$|\/(?:__tests__|tests?|specs?|oracles?|fixtures?)\//i.test(name));
const token = z.string().max(4096).regex(/^[!-~]+$/);
const request = z.strictObject({
  repo: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/),
  project: z.string().max(400).regex(/^[a-zA-Z0-9_.:-]+$/),
  baseSha: sha, digest: Digest,
  files: z.record(path, z.string().min(1).max(256 * 1024)),
  githubToken: token, sonarToken: token.optional(),
  timeoutMs: z.int().min(1).max(600_000).default(180_000),
  claim: z.custom<(operation: string) => boolean>(value => typeof value === 'function'),
});
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const pullRequests = z.object({ pullRequests: z.array(z.looseObject({ key: z.string() })) });
const snapshot = z.object({
  branch: z.string(), base: z.literal('main'), target: z.literal('main').optional(), url: z.string(),
  commit: z.object({ sha }), status: z.object({ qualityGateStatus: z.enum(['OK', 'ERROR']) }),
  analysisDate: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/)
    .refine(value => Number.isFinite(Date.parse(value))),
  analysisId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
});
const status = z.object({ projectStatus: z.object({ status: z.enum(['OK', 'ERROR']), ignoredConditions: z.boolean() }) });

async function sonar(api: Api, repo: string, project: string, branch: string, number: number,
  revision: string, started: string): Promise<AnalysisEvidence | undefined> {
  const pullRequest = String(number);
  async function read() {
    const page = pullRequests.parse(await api.sonar('project_pull_requests/list', { project }));
    const matches = page.pullRequests.filter(row => row.key === pullRequest);
    if (!matches.length) return;
    const [result] = z.tuple([snapshot]).parse(matches);
    if (result.branch !== branch || result.commit.sha !== revision ||
        result.url.toLowerCase() !== `https://github.com/${repo.toLowerCase()}/pull/${number}` ||
        Date.parse(result.analysisDate) < Date.parse(started)) throw new Error('Unrelated analysis');
    return result;
  }
  // PRs aren't long-lived branches. Never substitute project history or a project's latest gate.
  const first = await read();
  if (!first) return;
  const { analysisId, analysisDate } = first;
  const { projectStatus } = status.parse(await api.sonar('qualitygates/project_status',
    analysisId ? { analysisId } : { projectKey: project, pullRequest }));
  const last = await read();
  if (!last || last.analysisDate !== analysisDate || last.analysisId !== analysisId ||
      first.status.qualityGateStatus !== projectStatus.status || last.status.qualityGateStatus !== projectStatus.status) {
    throw new Error('Inconsistent analysis');
  }
  const gate = projectStatus.status === 'ERROR' ? 'failed' : projectStatus.ignoredConditions ? 'unavailable' : 'passed';
  return { gate, analysisDate, ...(analysisId && { analysisId }) };
}

/** Call only under locally authorized policy with an atomic, persistent insert-once claim. */
export async function coordinate(input: z.input<typeof request>): Promise<AnalysisEvidence> {
  const evidence: AnalysisEvidence = { gate: 'unavailable' };
  try {
    const options = request.parse(input);
    const { repo, project, baseSha, digest } = options;
    const files = Object.entries(options.files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    if (!files.length || files.length > 32 || files.some(([, body]) => body.includes('\0') ||
        body !== Buffer.from(body).toString()) || Buffer.byteLength(JSON.stringify(files)) > 1024 * 1024 ||
        hash(files) !== digest) return evidence;
    const identity = hash([repo.toLowerCase(), baseSha, digest]);
    const branch = `nemesis/${identity}`;
    const api = client(options, identity);
    const pr = await draft(api, { repo, baseSha, digest, branch, files });
    evidence.revision = pr.revision;
    evidence.pullRequest = pr.number;
    do {
      const run = await pr.actions();
      if (run?.status !== 'completed') continue;
      evidence.runId = run.id;
      if (run.conclusion !== 'success') return evidence;
      const result = await sonar(api, repo, project, branch, pr.number, pr.revision, run.created_at);
      if (!result) continue;
      if (result.gate === 'passed') await pr.recheck(run.id);
      return { ...evidence, ...result };
    } while (await api.wait());
    return { ...evidence, gate: 'pending' };
  } catch {
    // Do not expose credentials, source, remote text or validator diagnostics to the ledger.
    return evidence;
  }
}
