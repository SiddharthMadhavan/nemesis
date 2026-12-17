// Shared with the read-only viewer; never import fixtures or worker code into the browser.
export const scenarioCapacity = 128;
export const trialsPerPolicy = 10;
export const armCapacity = 2 * scenarioCapacity;
export const trialCapacity = armCapacity * trialsPerPolicy;
export const workerCapacity = 2 * trialCapacity;
export const maximumAttempts = 20_000;
export const commerceName = (index:number) => `commerce-${String(index+1).padStart(3,'0')}`;
