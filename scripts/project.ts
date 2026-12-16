import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { evaluate } from '../src/evaluation.js';
import { runProjectShift } from '../src/project-shift.js';
import { Tirion } from '../src/tirion.js';

async function main() {
  const [authorization, authorizedTarget, revision, shiftId, image, requirements, publish, ...extra] = process.argv.slice(2);
  if (authorization !== '--authorize-source' || !authorizedTarget || !/^[a-f0-9]{40}$/.test(revision) ||
      !shiftId || !/^(?:[a-z0-9][a-z0-9._/:-]*@)?sha256:[0-9a-f]{64}$/.test(image) || !requirements ||
      (publish !== undefined && publish !== '--publish-draft') || extra.length) {
    throw new Error('Invalid arguments');
  }
  const env = process.env;
  const githubToken = env.GITHUB_TOKEN;
  if (publish && !githubToken) throw new Error('Missing draft credential');
  if (env.NEMESIS_EVALUATOR !== undefined && env.NEMESIS_EVALUATOR !== 'operator') throw new Error('Invalid evaluator mode');
  const result = await runProjectShift({
    evaluate: env.NEMESIS_EVALUATOR === 'operator' ? files => {
      const key = readFileSync('C:\\ProgramData\\NemesisOperator\\exchange\\session.key');
      return evaluate(key, files).finally(() => key.fill(0));
    } : undefined,
    shiftId, authorizedTarget, revision, image, requirements,
    directory: fileURLToPath(new URL('../.nemesis/', import.meta.url)),
    red: new Tirion({ profile: env.NEMESIS_RED_PROFILE, model: env.NEMESIS_RED_MODEL }),
    blue: new Tirion({ profile: env.NEMESIS_BLUE_PROFILE, model: env.NEMESIS_BLUE_MODEL }),
    publishDraft: publish && githubToken ? { githubToken, sonarToken: env.SONAR_TOKEN } : undefined,
  });
  console.log(JSON.stringify(result));
  if (result.disposition !== 'accepted') process.exitCode = result.disposition === 'rejected' ? 1 : 2;
}

main().catch(() => {
  console.error('Project shift unavailable. Check authorization, baseline, image and local evidence; resume with the same ID.');
  process.exitCode = 1;
});
