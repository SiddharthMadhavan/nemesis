import { z } from 'zod';
import { workerCapacity } from './portfolio-limits.js';
import { Id } from './contracts.js';

const limit = z.int().min(1).max(4);
export const teamLimits = z.strictObject({ red:limit.default(2), blue:limit.default(2) });
export type Limits = z.infer<typeof teamLimits>;
const timestamp = z.int().min(0).max(8e15);
const assignment = z.object({
  id:Id, trialId:Id, index:z.int().min(0).max(15), module:z.enum(['inventory','pricing','orders']),
  reason:z.enum(['explore','exploit','fixed','confirmed','compete']),
  spawned:timestamp, dispatched:timestamp.optional(), finished:timestamp.optional(), retired:timestamp.optional(),
  outcome:z.enum(['reproduced','unconfirmed','duplicate','verified','rejected','failed','budget','review']).optional(),
  decision:z.enum(['retain','discard','credit','no-credit']).optional(),
  gain:z.int().min(0).max(16).optional(),
});
export const workerRecord = z.discriminatedUnion('role',[
  assignment.extend({ role:z.literal('red'), strategy:z.enum(['boundaries','money']) }),
  assignment.extend({ role:z.literal('blue'), strategy:z.enum(['comparisons','rounding']) }),
]);
export type WorkerRecord = z.infer<typeof workerRecord>;
export const teamRecord = z.object({ limits:teamLimits, workers:z.array(workerRecord).max(workerCapacity) });
export type TeamRecord = z.infer<typeof teamRecord>;
