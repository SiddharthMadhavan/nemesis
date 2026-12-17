import { fileURLToPath } from 'node:url';
import { runDemo } from '../src/demo.js';

const [id, image, mode, budget, ...rest] = process.argv.slice(2);
if (!['offline','tirion'].includes(mode) || !['once','shift'].includes(budget) || rest.length) throw Error('Invalid demo options');
const result = await runDemo({ id, image, directory: fileURLToPath(new URL('../.nemesis/demo/', import.meta.url)),
  live: mode === 'tirion', once: budget === 'once' });
console.log(JSON.stringify(result, null, 2));
if (result.status === 'human-review' || !result.history.some(row => row.improved)) process.exitCode = 2;
