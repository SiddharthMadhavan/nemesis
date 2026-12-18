import { measureCatalogue, validateDefects, validateExpectations, validateSuites } from '../src/commerce-validation.js';

const [image, stage = 'all'] = process.argv.slice(2);
const checks = { expectations:validateExpectations, suites:validateSuites, defects:validateDefects };
if (!/^sha256:[0-9a-f]{64}$/.test(image) || (stage !== 'all' && !Object.hasOwn(checks,stage))) {
  throw Error('Expected immutable image ID and optionally expectations, suites or defects');
}
const report = measureCatalogue();
console.log(JSON.stringify({ at:new Date(),image,...report }));
for (const [name,check] of Object.entries(checks)) {
  if (stage === 'all' || name === stage) {
    const result = await check(image);
    console.log(JSON.stringify({ at:new Date(),contentId:report.contentId,stage:name,result }));
  }
}
