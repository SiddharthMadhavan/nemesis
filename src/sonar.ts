import { z } from 'zod';
import type { Gate } from './contracts.js';

const history = z.object({ analyses: z.array(z.object({ key: z.string().min(1), revision: z.string().optional() })) });
const status = z.object({ projectStatus: z.object({ status: z.string(), ignoredConditions: z.boolean() }) });

/** Only a trusted external scanner may publish the candidate digest as its analysis revision. */
export async function qualityGate(digest: string, project: string | undefined, token: string | undefined,
  request = fetch): Promise<Gate> {
  if (!project) return 'unavailable';
  async function get(path: string, params: Record<string, string>) {
    const url = new URL(path, 'https://sonarcloud.io');
    url.search = new URLSearchParams(params).toString();
    const response = await request(url, {
      redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new Error('Cloud unavailable');
    return response.json();
  }
  try {
    const { analyses } = history.parse(await get('/api/project_analyses/search', { project }));
    const analysis = analyses.find(a => a.revision === digest);
    if (!analysis) return 'pending';
    const { projectStatus } = status.parse(await get('/api/qualitygates/project_status', { analysisId: analysis.key }));
    if (projectStatus.status === 'ERROR') return 'failed';
    return projectStatus.status === 'OK' && !projectStatus.ignoredConditions ? 'passed' : 'unavailable';
  } catch { return 'unavailable'; }
}
