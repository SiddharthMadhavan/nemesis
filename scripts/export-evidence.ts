import { fileURLToPath } from 'node:url';
import { exportSubmission } from '../src/submission.js';

if (process.argv.length !== 3) throw Error('Expected one portfolio run ID');
const directory = fileURLToPath(new URL('../.nemesis/portfolio/',import.meta.url));
console.log(exportSubmission(directory,process.argv[2]));
