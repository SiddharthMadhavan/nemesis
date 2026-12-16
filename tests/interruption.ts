// Unit-test child: exit inside a simulated provider call, without unwinding the controller.
import { runShift } from '../src/workflow.js';

await runShift({
  shiftId: 'unit', authorizedTarget: process.argv[2], directory: process.argv[3], disposable: true,
  red: { discover: async () => ({ output: { input: -1 }, attempts: [{ exit: 0, durationMs: 1, error: null }] }) },
  blue: { repair: async () => process.exit(42) },
  gate: async () => 'unavailable',
});
