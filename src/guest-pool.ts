import { coordinate } from './analysis.js';
import { checkProject } from './docker.js';
import type { Verification } from './revalidate.js';

// The public controller can have eight jobs in flight. Never make the local
// Docker engine launch eight memory-limited compilers at once. A slot belongs
// to a verification step, not a manager, worker, model invocation or queue item.
export function guestPool() {
  const waiting:Array<() => void> = [];
  let available = 2;
  return async function run<T>(operation:() => Promise<T>):Promise<T> {
    if (available) available--;
    else await new Promise<void>(resolve => waiting.push(resolve));
    try { return await operation(); }
    finally {
      const next = waiting.shift();
      if (next) next();
      else available++;
    }
  };
}

export function pooledVerification(api:Verification):Verification {
  const run = guestPool();
  const check:typeof checkProject = (...args) => run(() => (api.checkProject ?? checkProject)(...args));
  return { ...api,checkProject:check,publicChecks:(...args) => run(() => api.publicChecks(...args)),
    runProjectShift:options => api.runProjectShift(options,{checkProject:check,coordinate}) };
}
